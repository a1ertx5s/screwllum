export type FlagValue = string | true | string[];

export interface ParsedCliArgs {
  positionals: string[];
  flags: Record<string, FlagValue>;
}

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  const positionals: string[] = [];
  const flags: Record<string, FlagValue> = {};

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    if (arg === '--') {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (!arg.startsWith('--') || arg === '--') {
      positionals.push(arg);
      continue;
    }
    let key = arg.slice(2);
    let value: string | true;
    const equals = key.indexOf('=');
    if (equals >= 0) {
      value = key.slice(equals + 1);
      key = key.slice(0, equals);
    } else if (index + 1 < argv.length && !argv[index + 1]?.startsWith('--')) {
      value = argv[index + 1] ?? '';
      index += 1;
    } else {
      value = true;
    }
    const previous = flags[key];
    if (previous === undefined) flags[key] = value;
    else if (Array.isArray(previous)) previous.push(String(value));
    else flags[key] = [String(previous), String(value)];
  }

  return { positionals, flags };
}

export function booleanFlag(flags: Record<string, FlagValue>, name: string): boolean {
  const value = flags[name];
  return value === true || value === 'true' || Array.isArray(value);
}

export function optionalString(
  flags: Record<string, FlagValue>,
  name: string,
): string | undefined {
  const value = flags[name];
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return value[value.length - 1];
  if (value === true) throw new Error(`Option --${name} requires a value`);
  return value;
}

export function requiredString(
  flags: Record<string, FlagValue>,
  name: string,
): string {
  const value = optionalString(flags, name);
  if (value === undefined || value.trim() === '') {
    throw new Error(`Missing required option --${name}`);
  }
  return value;
}

export function allStrings(
  flags: Record<string, FlagValue>,
  name: string,
): string[] {
  const value = flags[name];
  if (value === undefined) return [];
  if (Array.isArray(value)) return value;
  if (value === true) throw new Error(`Option --${name} requires a value`);
  return [value];
}

export function optionalInteger(
  flags: Record<string, FlagValue>,
  name: string,
): number | undefined {
  const raw = optionalString(flags, name);
  if (raw === undefined) return undefined;
  if (!/^-?(0|[1-9][0-9]*)$/.test(raw)) {
    throw new Error(`Option --${name} must be an integer`);
  }
  return Number(raw);
}
