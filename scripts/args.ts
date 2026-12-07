/** Command-line options for the scripts, given as `--name value`. */

/** The value after `--name`, or the fallback when it is missing. */
export function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

/** An option that must be one of a fixed set of words. Throws on anything else. */
export function choice<T extends string>(name: string, options: readonly T[], fallback: T): T {
  const value = arg(name, fallback);
  const picked = options.find((o) => o === value);
  if (picked === undefined) throw new Error(`--${name} must be one of ${options.join(', ')}, not "${value}"`);
  return picked;
}
