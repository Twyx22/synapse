/** Visual identity for interactive, human-facing headings only. */
export function brandHeading(
  heading: string,
  tty = process.stdout.isTTY === true,
  env: Partial<Pick<NodeJS.ProcessEnv, "NO_COLOR" | "TERM">> = process.env,
): string {
  if (!tty || env.TERM === "dumb") return heading;
  const junction = ">--<>--<";
  const prefix = env.NO_COLOR !== undefined ? junction : `\x1b[36m${junction}\x1b[0m`;
  return `${prefix}  ${heading}`;
}
