"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { supabase, isSupabaseConfigured } from "@/lib/supabaseClient";
import { useAuth } from "@/context/AuthContext";
import { ShieldCheck, Lock, Mail, Eye, EyeOff, ArrowRight, KeyRound, CheckCircle2, AlertTriangle } from "lucide-react";

export default function AuthPage() {
    const router = useRouter();
    const { isPasswordRecovery, clearPasswordRecovery } = useAuth();

    const [mode, setMode] = useState<"login" | "recovery">("login");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [message, setMessage] = useState<string | null>(null);

    const activeMode: "login" | "recovery" | "reset" = isPasswordRecovery ? "reset" : mode;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError(null);
        setMessage(null);
        let didLoginSuccess = false;

        try {
            if (activeMode === "reset") {
                if (newPassword.length < 6) {
                    setError("A nova senha deve ter pelo menos 6 caracteres.");
                    return;
                }
                if (newPassword !== confirmPassword) {
                    setError("As senhas não conferem.");
                    return;
                }
                const { error: updErr } = await supabase.auth.updateUser({ password: newPassword });
                if (updErr) throw updErr;
                setMessage("Senha atualizada com sucesso! Redirecionando...");
                clearPasswordRecovery();
                didLoginSuccess = true;
                setTimeout(() => router.replace("/"), 900);
                return;
            }

            if (activeMode === "recovery") {
                const { error: recErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
                    redirectTo: typeof window !== "undefined" ? `${window.location.origin}/auth` : undefined,
                });
                if (recErr) throw recErr;
                setMessage("Link de recuperação enviado para seu e-mail, caso a conta exista.");
                return;
            }

            const { error: signInErr } = await supabase.auth.signInWithPassword({
                email: email.trim(),
                password,
            });
            if (signInErr) throw signInErr;
            didLoginSuccess = true;
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : "Falha na autenticação.";
            if (/Invalid login credentials/i.test(msg)) {
                setError("E-mail ou senha incorretos.");
            } else {
                setError(msg);
            }
        } finally {
            if (!didLoginSuccess) {
                setLoading(false);
            }
        }
    };

    const loadingLabel =
        activeMode === "reset"
            ? "Salvando nova senha..."
            : activeMode === "recovery"
                ? "Enviando link..."
                : "Autenticando...";

    return (
        <div
            style={{
                minHeight: "100vh",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "1.5rem",
                background:
                    "radial-gradient(ellipse 70% 50% at 50% 0%, rgba(99, 102, 241, 0.16), transparent 65%), var(--bg-canvas)",
            }}
        >
            <div style={{ width: "100%", maxWidth: 420 }}>
                <div style={{ textAlign: "center", marginBottom: "1.75rem" }}>
                    <div
                        style={{
                            width: 56,
                            height: 56,
                            margin: "0 auto 1rem",
                            borderRadius: "1rem",
                            background: "linear-gradient(135deg, #6366f1 0%, #34d399 100%)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: "#090b10",
                            boxShadow: "0 14px 32px -8px rgba(99, 102, 241, 0.55)",
                        }}
                    >
                        <ShieldCheck size={28} strokeWidth={2.4} />
                    </div>
                    <div className="page-eyebrow" style={{ justifyContent: "center" }}>
                        Obsidian Private Vault
                    </div>
                    <h1 style={{ fontSize: "1.65rem", marginTop: "0.2rem" }}>Gestão Patrimonial</h1>
                    <p style={{ fontSize: "0.88rem", marginTop: "0.35rem" }}>
                        {activeMode === "reset"
                            ? "Defina sua nova senha de acesso ao cofre."
                            : activeMode === "login"
                                ? "Acesso restrito ao painel consolidado de ativos."
                                : "Informe seu e-mail para receber o link de redefinição."}
                    </p>
                </div>

                {!isSupabaseConfigured && (
                    <div
                        role="alert"
                        className="card-subtle"
                        style={{
                            marginBottom: "1rem",
                            borderColor: "var(--warning-border)",
                            background: "var(--warning-soft)",
                            color: "var(--warning)",
                            fontSize: "0.82rem",
                            display: "flex",
                            alignItems: "center",
                            gap: "0.6rem",
                        }}
                    >
                        <AlertTriangle size={18} />
                        <span>Variáveis NEXT_PUBLIC_SUPABASE_URL/ANON_KEY não configuradas neste ambiente.</span>
                    </div>
                )}

                <div
                    className="card"
                    style={{
                        padding: "1.75rem",
                        background: "rgba(17, 20, 29, 0.92)",
                        backdropFilter: "blur(18px)",
                        boxShadow: "var(--shadow-lg), inset 0 1px 0 rgba(255,255,255,0.07)",
                    }}
                >
                    {error && (
                        <div
                            role="alert"
                            className="card-subtle"
                            style={{
                                marginBottom: "1rem",
                                padding: "0.75rem 0.9rem",
                                background: "var(--danger-soft)",
                                borderColor: "var(--danger-border)",
                                color: "var(--danger)",
                                fontSize: "0.84rem",
                                fontWeight: 500,
                            }}
                        >
                            {error}
                        </div>
                    )}

                    {message && (
                        <div
                            role="status"
                            className="card-subtle"
                            style={{
                                marginBottom: "1rem",
                                padding: "0.75rem 0.9rem",
                                background: "var(--success-soft)",
                                borderColor: "var(--success-border)",
                                color: "var(--success)",
                                fontSize: "0.84rem",
                                fontWeight: 500,
                            }}
                        >
                            {message}
                        </div>
                    )}

                    <form onSubmit={handleSubmit}>
                        {activeMode !== "reset" && (
                            <div className="form-group">
                                <label htmlFor="auth-email" className="label">
                                    E-mail
                                </label>
                                <div style={{ position: "relative" }}>
                                    <Mail
                                        size={16}
                                        style={{
                                            position: "absolute",
                                            left: "0.9rem",
                                            top: "50%",
                                            transform: "translateY(-50%)",
                                            color: "var(--text-muted)",
                                        }}
                                    />
                                    <input
                                        id="auth-email"
                                        type="email"
                                        required
                                        autoComplete="email"
                                        placeholder="voce@exemplo.com"
                                        value={email}
                                        onChange={(e) => setEmail(e.target.value)}
                                        className="input"
                                        style={{ paddingLeft: "2.5rem" }}
                                    />
                                </div>
                            </div>
                        )}

                        {activeMode === "login" && (
                            <div className="form-group">
                                <label htmlFor="auth-password" className="label">
                                    Senha
                                </label>
                                <div style={{ position: "relative" }}>
                                    <Lock
                                        size={16}
                                        style={{
                                            position: "absolute",
                                            left: "0.9rem",
                                            top: "50%",
                                            transform: "translateY(-50%)",
                                            color: "var(--text-muted)",
                                        }}
                                    />
                                    <input
                                        id="auth-password"
                                        type={showPassword ? "text" : "password"}
                                        required
                                        minLength={6}
                                        autoComplete="current-password"
                                        placeholder="••••••••"
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                        className="input"
                                        style={{ paddingLeft: "2.5rem", paddingRight: "2.75rem" }}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowPassword((prev) => !prev)}
                                        aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                                        style={{
                                            position: "absolute",
                                            right: "0.65rem",
                                            top: "50%",
                                            transform: "translateY(-50%)",
                                            color: "var(--text-muted)",
                                            cursor: "pointer",
                                            padding: "0.25rem",
                                            display: "flex",
                                        }}
                                    >
                                        {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                                    </button>
                                </div>
                            </div>
                        )}

                        {activeMode === "reset" && (
                            <>
                                <div className="form-group">
                                    <label htmlFor="auth-new-password" className="label">
                                        Nova Senha (mínimo 6 caracteres)
                                    </label>
                                    <div style={{ position: "relative" }}>
                                        <Lock
                                            size={16}
                                            style={{
                                                position: "absolute",
                                                left: "0.9rem",
                                                top: "50%",
                                                transform: "translateY(-50%)",
                                                color: "var(--text-muted)",
                                            }}
                                        />
                                        <input
                                            id="auth-new-password"
                                            type={showPassword ? "text" : "password"}
                                            required
                                            minLength={6}
                                            autoComplete="new-password"
                                            placeholder="••••••••"
                                            value={newPassword}
                                            onChange={(e) => setNewPassword(e.target.value)}
                                            className="input"
                                            style={{ paddingLeft: "2.5rem", paddingRight: "2.75rem" }}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setShowPassword((prev) => !prev)}
                                            aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                                            style={{
                                                position: "absolute",
                                                right: "0.65rem",
                                                top: "50%",
                                                transform: "translateY(-50%)",
                                                color: "var(--text-muted)",
                                                cursor: "pointer",
                                                padding: "0.25rem",
                                                display: "flex",
                                            }}
                                        >
                                            {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                                        </button>
                                    </div>
                                </div>

                                <div className="form-group">
                                    <label htmlFor="auth-confirm-password" className="label">
                                        Confirmar Nova Senha
                                    </label>
                                    <input
                                        id="auth-confirm-password"
                                        type={showPassword ? "text" : "password"}
                                        required
                                        minLength={6}
                                        autoComplete="new-password"
                                        placeholder="••••••••"
                                        value={confirmPassword}
                                        onChange={(e) => setConfirmPassword(e.target.value)}
                                        className="input"
                                    />
                                </div>
                            </>
                        )}

                        <button
                            type="submit"
                            className="btn btn-primary btn-lg btn-full"
                            disabled={loading || !isSupabaseConfigured}
                            style={{ marginTop: "0.5rem" }}
                        >
                            {loading ? (
                                loadingLabel
                            ) : activeMode === "reset" ? (
                                <>
                                    <CheckCircle2 size={17} />
                                    Salvar Nova Senha
                                </>
                            ) : activeMode === "login" ? (
                                <>
                                    Entrar no Painel
                                    <ArrowRight size={17} />
                                </>
                            ) : (
                                <>
                                    <KeyRound size={16} />
                                    Enviar Link de Recuperação
                                </>
                            )}
                        </button>
                    </form>

                    {activeMode !== "reset" && (
                        <div
                            style={{
                                marginTop: "1.25rem",
                                paddingTop: "1rem",
                                borderTop: "1px solid var(--border-subtle)",
                                display: "flex",
                                justifyContent: "center",
                            }}
                        >
                            <button
                                type="button"
                                onClick={() => {
                                    setMode(mode === "login" ? "recovery" : "login");
                                    setError(null);
                                    setMessage(null);
                                }}
                                className="btn btn-ghost btn-sm"
                            >
                                {mode === "login" ? "Esqueci minha senha" : "Voltar para o login"}
                            </button>
                        </div>
                    )}
                </div>

                <p
                    style={{
                        textAlign: "center",
                        fontSize: "0.74rem",
                        color: "var(--text-muted)",
                        marginTop: "1.25rem",
                    }}
                >
                    Ambiente privado protegido por autenticação JWT e RLS.
                </p>
            </div>
        </div>
    );
}
