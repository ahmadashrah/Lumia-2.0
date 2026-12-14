/** Runs once when the web server starts: refuse to serve with an unsafe production configuration. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertEnvironment } = await import("./lib/env");
    assertEnvironment("web");
  }
}
