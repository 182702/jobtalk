/**
 * Shown on every page of a preview (test) deployment, so a tester never mistakes it for the live app.
 * Renders nothing on production. Vercel sets VERCEL_ENV at build time.
 */
export function TestBanner() {
  if (process.env.VERCEL_ENV !== "preview") return null;
  return (
    <div
      role="status"
      style={{ background: "#FF7900", color: "#101114", padding: "6px 12px", fontSize: 13, fontWeight: 700, textAlign: "center" }}
    >
      TEST BUILD, not the live app. Use test customers only. / PRUEBA: no es la app en vivo. Use solo clientes de prueba.
    </div>
  );
}
