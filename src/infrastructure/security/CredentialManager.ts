import { safeStorage } from "electron";

export class CredentialManager {
  canEncryptInMemory(): boolean {
    return safeStorage.isEncryptionAvailable();
  }

  protectInMemory(value: string): Buffer {
    if (!this.canEncryptInMemory()) {
      throw new Error("El almacenamiento seguro no está disponible.");
    }
    return safeStorage.encryptString(value);
  }
}
