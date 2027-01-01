import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import {
  IsString,
  Length,
  Matches,
  Min,
  IsOptional,
  IsInt,
  IsIn,
  IsArray,
} from "class-validator";
import { Position, score, model, analyse, preview, isAdmissible } from "./stage";

export class Login {
  @IsIn(["director", "operator", "critic"]) name!: string;
  @IsString() @Length(8, 120) password!: string;
}

export class Command {
  @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsInt() @Min(0) version!: number;
  @IsIn(["open", "queue", "record", "submit", "publish"]) action!: string;
  @IsOptional() @IsArray() @IsInt({ each: true }) target?: number[];
  @IsOptional() @IsInt() @Min(-1) stall?: number;
}

export class CheckDto {
  @IsArray() @IsInt({ each: true }) target!: number[];
  @IsOptional() @IsInt() @Min(-1) stall?: number;
}

export type State = Position & {
  phase: string;
  version: number;
  pending: number[];
  prevCells?: number[];
  scoreTitle?: string;
  modelVersion?: string;
};

export function opening(): State {
  return {
    phase: "Dark",
    version: 0,
    pending: [],
    tick: 0,
    cells: [...score.home],
    prevCells: [...score.home],
    energy: 0,
    loss: 0,
    fault: false,
    scoreTitle: score.title,
    modelVersion: model.version,
  };
}

export function sameCommand(a: Command, b: Command): boolean {
  if (a.action !== b.action || a.version !== b.version) return false;
  if ((a.stall ?? undefined) !== (b.stall ?? undefined)) return false;
  const ta = a.target ?? undefined;
  const tb = b.target ?? undefined;
  if (ta === undefined && tb === undefined) return true;
  if (!ta || !tb || ta.length !== tb.length) return false;
  return ta.every((v, i) => v === tb[i]);
}

export function decide(before: State, c: Command, actor: string): State {
  const role =
    c.action === "record"
      ? "operator"
      : c.action === "publish"
        ? "critic"
        : "director";
  if (role !== actor) throw new ForbiddenException("Forbidden for role " + actor);
  if (c.version !== before.version)
    throw new ConflictException("Version conflict");

  // Reject payload fields that do not belong to the selected action
  if (c.action !== "queue" && c.target !== undefined)
    throw new BadRequestException("target is only permitted for queue");
  if (c.action !== "record" && c.stall !== undefined)
    throw new BadRequestException("stall is only permitted for record");

  const s = structuredClone(before);
  if (s.phase === "Dark" && c.action === "open") {
    s.phase = "Live";
  } else if (s.phase === "Live" && c.action === "queue") {
    if (!c.target) throw new BadRequestException("target is required for queue");
    const p = preview(s, c.target, -1, score);
    if (!p.ok) throw new BadRequestException(p.reason || "Invalid target");
    if (!isAdmissible(s, c.target, score))
      throw new BadRequestException(
        "Target does not satisfy guarantee across all permitted stalls",
      );
    s.pending = [...c.target];
    s.phase = "Pending";
  } else if (s.phase === "Pending" && c.action === "record") {
    const stall = c.stall ?? -1;
    const p = preview(s, s.pending, stall, score);
    if (!p.ok || !p.frame)
      throw new BadRequestException(p.reason || "Invalid frame");
    s.prevCells = [...s.cells];
    Object.assign(s, p.frame);
    s.pending = [];
    s.phase = "Live";
  } else if (
    s.phase === "Live" &&
    c.action === "submit" &&
    s.tick === score.haze.length
  ) {
    if (!s.cells.every((v, i) => v === score.home[i]))
      throw new ConflictException("Closing pose does not match home");
    s.phase = "Review";
  } else if (s.phase === "Review" && c.action === "publish") {
    s.phase = "Published";
  } else {
    throw new ConflictException("Action unavailable");
  }
  s.version++;
  return s;
}

export function view(s: State) {
  return {
    ...s,
    ...analyse(s, score, s.prevCells ?? s.cells),
  };
}
