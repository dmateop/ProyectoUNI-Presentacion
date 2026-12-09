export class ExecutionContext {
  private readonly values = new Map<string, unknown>();

  constructor(
    readonly rowId: string,
    readonly runId: string,
  ) {}

  set(key: string, value: unknown): void {
    this.values.set(key, value);
  }

  get<T>(key: string): T | undefined {
    return this.values.get(key) as T | undefined;
  }

  snapshot(): Readonly<Record<string, unknown>> {
    return Object.fromEntries(this.values);
  }
}
