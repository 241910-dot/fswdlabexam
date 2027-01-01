import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import {
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
  Module,
  Param,
  Query,
  Req,
  Injectable,
  ExecutionContext,
  BadRequestException,
  UnauthorizedException,
  ValidationPipe,
  Header,
} from "@nestjs/common";
import { static as files, Request, Response, NextFunction } from "express";
import { compare, hashSync } from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { collectDefaultMetrics, register, Histogram } from "prom-client";
import { init, db, Ledger } from "./store";
import { CheckDto, Command, Login } from "./show";
import {
  score,
  model,
  recommend,
  analyse,
  preview,
  options,
  geometricTargets,
  enumeratePlacements,
  exportCertificate,
  minEdits,
  greedyNextTarget,
} from "./stage";
import { verifyCertificate } from "./verify";

const secret = process.env.JWT_SECRET || randomBytes(48).toString("hex");
if (
  process.env.DATABASE_URL &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
)
  throw new Error("Set a shared signing key");

const credentials = new Map(
  ["director", "operator", "critic"].map((role) => {
    const pass = process.env[role.toUpperCase() + "_PASSWORD"];
    if (process.env.DATABASE_URL && !pass)
      throw new Error("Configure role passwords");
    return [role, hashSync(pass || role + "-local", 10)];
  }),
);

const auth = { issuer: "parallax", audience: "console" };
const latency = new Histogram({
  name: "parallax_http_seconds",
  help: "HTTP latency",
  labelNames: ["method", "status"],
  buckets: [0.005, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});
collectDefaultMetrics();

@Injectable()
class Session {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    try {
      const payload = jwt.verify(
        (req.headers.authorization || "").replace(/^Bearer /, ""),
        secret,
        { ...auth, algorithms: ["HS256"] },
      );
      req.actor = payload.sub;
    } catch {
      throw new UnauthorizedException();
    }
    if (req.params.id && !/^[a-z0-9-]{1,40}$/.test(req.params.id))
      throw new BadRequestException("Invalid show");
    return true;
  }
}

@Controller()
class Public {
  @Get("health") async health() {
    await db.query("SELECT 1");
    return { ok: true, node: hostname() };
  }
  @Get("metrics")
  @Header("Content-Type", "text/plain; version=0.0.4")
  metrics() {
    return register.metrics();
  }
  @Post("login") async login(@Body() input: Login) {
    if (!(await compare(input.password, credentials.get(input.name)!)))
      throw new UnauthorizedException();
    return {
      role: input.name,
      token: jwt.sign({}, secret, {
        ...auth,
        subject: input.name,
        expiresIn: "45m",
      }),
    };
  }
}

@Controller("api")
@UseGuards(Session)
class ConsoleApi {
  constructor(private readonly ledger: Ledger) {}

  @Get("score") score() {
    return { ...score, model };
  }

  @Get("show/:id/plan") async plan(
    @Param("id") id: string,
    @Query("at") at?: string,
  ) {
    const s = await this.ledger.read(
      id,
      at === undefined ? undefined : Number(at),
    );
    return {
      ...recommend(s),
      greedyTarget: greedyNextTarget(s),
      showVersion: s.version,
    };
  }

  @Get("show/:id/certificate") async certificate(
    @Param("id") id: string,
    @Query("at") at?: string,
  ) {
    const s = await this.ledger.read(
      id,
      at === undefined ? undefined : Number(at),
    );
    return exportCertificate(s);
  }

  @Post("show/:id/verify") verify(@Body() cert: any) {
    return verifyCertificate(cert, score, model);
  }

  @Get("concession") concession() {
    return minEdits(score, 2);
  }

  @Get("caretaker") caretaker() {
    const caretakerScore = {
      title: "Caretaker Experiment",
      home: [0, 2, 16],
      blocked: [],
      seal: [0, 1, 2],
      haze: [0, 0, 0, 0],
      cues: [],
    };
    const start = {
      tick: 0,
      cells: [0, 2, 16],
      energy: 0,
      loss: 0,
      fault: false,
    };
    return {
      score: caretakerScore,
      moveAto3: preview(start, [3, 2, 16], -1, caretakerScore),
      stallA: preview(start, [3, 2, 16], 0, caretakerScore),
    };
  }

  @Get("placements") placements(@Query("tick") tick?: string) {
    const t = Number(tick);
    const cue = score.cues.find((c) => c.tick === t);
    if (!cue) throw new BadRequestException("No cue at requested tick");
    return enumeratePlacements(cue.masks);
  }

  @Get("show/:id/analysis") async analysis(
    @Param("id") id: string,
    @Query("at") at?: string,
  ) {
    const s = await this.ledger.read(
      id,
      at === undefined ? undefined : Number(at),
    );
    return {
      ...analyse(s, score, s.prevCells ?? s.cells),
      targets: options(s),
      geometricCount: geometricTargets(s).length,
      greedyTarget: greedyNextTarget(s),
    };
  }

  @Post("show/:id/check") async check(
    @Param("id") id: string,
    @Body() input: CheckDto,
  ) {
    const s = await this.ledger.read(id);
    const result = preview(s, input.target, input.stall ?? -1);
    return { ...result, frame: result.ok ? result.frame : null };
  }

  @Get("show/:id") state(@Param("id") id: string, @Query("at") at?: string) {
    return this.ledger.read(id, at === undefined ? undefined : Number(at));
  }

  @Get("show/:id/events") events(@Param("id") id: string) {
    return this.ledger.events(id);
  }

  @Post("show/:id") command(
    @Param("id") id: string,
    @Body() c: Command,
    @Req() req: Request & { actor: string },
  ) {
    return this.ledger.apply(id, c, req.actor);
  }
}

@Module({ controllers: [Public, ConsoleApi], providers: [Session, Ledger] })
class App {}

async function main() {
  await init();
  const app = await NestFactory.create(App);
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.use((req: Request, res: Response, next: NextFunction) => {
    const request = randomUUID(),
      stop = latency.startTimer();
    res.setHeader("X-Request-Id", request);
    res.setHeader("X-Node", hostname());
    res.on("finish", () => {
      const seconds = stop({
        method: req.method,
        status: String(res.statusCode),
      });
      console.log(
        JSON.stringify({
          request,
          node: hostname(),
          method: req.method,
          path: req.path,
          status: res.statusCode,
          seconds,
        }),
      );
    });
    next();
  });
  app.use(files("public"));
  await app.listen(
    Number(process.env.PORT || 3000),
    process.env.HOST || "127.0.0.1",
  );
}
void main();
