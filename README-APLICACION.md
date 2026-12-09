# Commerce Regression QA Tool — ejecución en otra máquina

Guía para ejecutar el paquete Windows x64 sin instalar Node.js, npm, Postman ni Newman
globalmente.

## Requisitos

- Windows x64.
- Usuario con permisos para instalar aplicaciones por usuario.
- El instalador o paquete entregado por el equipo de release.

La aplicación inicia en modo **DEMO** y no realiza llamadas a APIs corporativas.

## Instalación con Squirrel

1. Recibe `commerce-regression-qa-tool-<version> Setup.exe` por el canal autorizado.
2. Verifica el hash SHA-256 entregado junto con el artefacto:

   ```powershell
   Get-FileHash -Algorithm SHA256 -LiteralPath '.\commerce-regression-qa-tool-0.1.0 Setup.exe'
   ```

3. Ejecuta el instalador y abre **Commerce Regression QA Tool** desde el acceso directo.
4. No ejecutes una segunda instancia: la aplicación enfoca la instancia existente.

La firma Authenticode debe verificarse por el procedimiento de TI. Un artefacto con estado
`UNSIGNED` no debe distribuirse fuera del entorno autorizado.

## Uso inicial

1. Confirma en **Configuración** que el modo es `DEMO`.
2. En **Editor**, usa los datos sintéticos incluidos.
3. En **Flujo integrado**, carga el ejemplo, prepara el plan y ejecuta Mock o loopback.
4. En **Regresión automatizada**, selecciona un perfil ejecutable, ejecuta la variante,
   revisa aserciones, cobertura e histórico, y exporta la evidencia si procede.
5. Las líneas base son locales, inmutables y solo se aprueban explícitamente.

No introduzcas credenciales, datos personales, colecciones privadas ni URLs corporativas.

## Datos locales

Los datos modificables se guardan bajo:

```text
%LOCALAPPDATA%\CommerceRegressionQaTool\
```

Incluyen filas, reportes, histórico, baselines, configuración local y logs. No copies esa
carpeta a un recurso compartido ni la incluyas en Git. Los recursos sintéticos empaquetados
son de solo lectura.

## Problemas frecuentes

- **La aplicación no inicia:** reinstala el paquete autorizado y conserva el mensaje de
  diagnóstico; no desactives antivirus, SmartScreen, TLS ni políticas de Windows.
- **Faltan recursos o worker:** utiliza un paquete completo generado por `npm run package`;
  no copies archivos desde `src` a una instalación.
- **Paquete DEMO inválido:** vuelve a importar únicamente un paquete de configuración local
  DEMO validado; los paquetes corporativos requieren el procedimiento externo aprobado.
- **Reporte no visible:** revisa la ruta local de datos y los permisos del usuario.

La instalación limpia, actualización, firma, habilitación de ambientes QA y aceptación
operativa requieren validación independiente de QA/TI.
