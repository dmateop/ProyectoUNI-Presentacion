import { z } from "zod";

/**
 * Credencial sintética para DEMO y fixtures. El valor por defecto contiene el marcador
 * REPLACE-WITH-APPROVED: es el único punto a sustituir si algún día hubiera una copia
 * aprobada. Solo se aceptan valores con prefijo SYNTH-; cualquier otro formato se rechaza.
 */
export const SyntheticAuthConfigSchema = z
  .object({
    schemaVersion: z.literal(1),
    reviewStatus: z.literal("NEEDS_REVIEW"),
    environmentId: z.literal("DEMO"),
    scheme: z.literal("Bearer"),
    tokenPrefix: z.literal("SYNTH-"),
    ttlSeconds: z.number().int().min(10).max(3600),
    syntheticToken: z
      .string()
      .regex(/^SYNTH-[A-Za-z0-9_-]{8,120}$/, "Solo se admiten credenciales sintéticas con prefijo SYNTH-."),
  })
  .refine(
    (config) => config.syntheticToken.startsWith(config.tokenPrefix),
    "La credencial sintética no coincide con su prefijo.",
  );

export type SyntheticAuthConfig = z.infer<typeof SyntheticAuthConfigSchema>;

/**
 * Sesión por ambiente. No se serializa ni entra en planes, journal, resultados ni informes.
 * La caducidad usa un reloj inyectable para pruebas deterministas.
 */
export class AuthSessionManager {
  private issued?: { token: string; expiresAt: number };
  private issuances = 0;

  constructor(
    private readonly config: SyntheticAuthConfig,
    private readonly environmentId: string,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Token vigente. Falla si la sesión no corresponde al ambiente del plan. */
  current(): string {
    if (this.environmentId !== this.config.environmentId) {
      throw new Error("Autenticación incompatible con el ambiente del plan.");
    }
    if (!this.issued || this.issued.expiresAt <= this.now()) {
      this.issued = {
        token: this.config.syntheticToken,
        expiresAt: this.now() + this.config.ttlSeconds * 1000,
      };
      this.issuances += 1;
    }
    return this.issued.token;
  }

  get issuedCount(): number {
    return this.issuances;
  }

  /** Valor que el fixture sintético espera recibir. Solo para pruebas y DEMO. */
  syntheticTokenForFixtures(): string {
    return this.config.syntheticToken;
  }
}
