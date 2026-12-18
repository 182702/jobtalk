// Runs once when the Node.js server starts. In a Preview deployment, refuses to start when the
// configuration could reach production services. A failed start means every request fails,
// which is the intended fail-closed behaviour.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { previewViolations } = await import("@/lib/deploy-guard");
  const problems = previewViolations(process.env);
  if (problems.length) {
    throw new Error(`Preview deployment refused to start:\n- ${problems.join("\n- ")}`);
  }
}
