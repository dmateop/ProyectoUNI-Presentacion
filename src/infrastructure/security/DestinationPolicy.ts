export class DestinationPolicy {
  isAllowed(destination: string, allowedHosts: readonly string[]): boolean {
    let url: URL;
    try {
      url = new URL(destination);
    } catch {
      return false;
    }
    return (
      url.protocol === "https:" &&
      allowedHosts.includes(url.hostname) &&
      Boolean(url.port || url.hostname)
    );
  }

  assertRealExecutionDisabled(): never {
    throw new Error(
      "La ejecución de APIs reales está deshabilitada en esta fase.",
    );
  }
}
