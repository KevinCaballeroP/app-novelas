"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import "../../style/AdminLogin.css";

// El registro público está cerrado: las cuentas se crean con el
// procedimiento administrativo descrito en docs/seguridad.md.
export default function AdminLogin() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const router = useRouter();

  // Si ya hay sesión válida, ir directamente al panel.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => {
        if (!cancelled && r.ok) router.replace("/admin");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [router]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (sending) return;
    setError("");
    setSending(true);

    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data.error || "No se pudo iniciar sesión");
        return;
      }

      // La sesión vive en una cookie HttpOnly que fija el servidor.
      setPassword("");
      router.replace("/admin");
    } catch {
      setError("No se pudo conectar con el servidor");
    } finally {
      setSending(false);
    }
  };

  return (
    <main className="login-container">
      <div className="login-card">
        <h1 className="login-title">Login Administrador</h1>

        <form onSubmit={handleSubmit} className="login-form">
          <input
            type="text"
            placeholder="Usuario"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="login-input"
            autoComplete="username"
            required
          />
          <input
            type="password"
            placeholder="Contraseña"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="login-input"
            autoComplete="current-password"
            required
          />
          <button type="submit" className="login-button" disabled={sending}>
            {sending ? "Entrando…" : "Entrar"}
          </button>
        </form>

        {error && <p className="login-error" role="alert">{error}</p>}
      </div>
    </main>
  );
}
