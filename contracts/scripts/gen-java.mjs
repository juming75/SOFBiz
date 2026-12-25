import { spawnSync } from "node:child_process"
import { delimiter, join } from "node:path"

// openapi-generator is a JVM tool. Resolve `java` through JAVA_HOME first so a
// stale java.exe on PATH (for example a Java 8 install) does not win.
const env = { ...process.env }
if (env.JAVA_HOME) {
  // Windows exposes the variable as `Path`; writing `PATH` creates a second
  // entry and cmd.exe may resolve only one of them.
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === "path") ?? "PATH"
  env[pathKey] = `${join(env.JAVA_HOME, "bin")}${delimiter}${env[pathKey] ?? ""}`
}

const args = [
  "openapi-generator-cli",
  "generate",
  "-i",
  "openapi/sof-erp-commerce.yaml",
  "-g",
  "java",
  "-o",
  "../plugins/carpai-erp-bridge/build/generated-contract",
  "-p",
  "modelPackage=org.apache.carpai.bridge.contract",
  "-p",
  "annotationLibrary=none",
  "-p",
  "useJakartaEe=true",
  "-p",
  "openApiNullable=false",
  "-p",
  "hideGenerationTimestamp=true",
  "--global-property=models,modelDocs=false,modelTests=false",
]

const result = spawnSync("npx", args, {
  stdio: "inherit",
  env,
  shell: process.platform === "win32",
})

process.exit(result.status ?? 1)
