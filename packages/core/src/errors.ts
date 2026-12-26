export class DomainValidationError extends Error {
  readonly issues: string[];

  constructor(message: string, issues: string[] = []) {
    super(issues.length > 0 ? `${message}: ${issues.join('; ')}` : message);
    this.name = 'DomainValidationError';
    this.issues = issues;
  }
}

export class InvalidTransitionError extends Error {
  constructor(
    readonly entity: string,
    readonly from: string,
    readonly action: string,
  ) {
    super(`Invalid ${entity} transition: ${from} --${action}--> ?`);
    this.name = 'InvalidTransitionError';
  }
}
