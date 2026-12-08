import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import ServiceWorkerRegister from "@/components/ServiceWorkerRegister";
import SystemHealthCheck from "@/components/SystemHealthCheck";
import { ToastProvider } from "@/components/ToastProvider";
import { AuthProvider } from "@/context/AuthContext";
import { AppProvider } from "@/context/AppContext";
import AppShell from "@/components/AppShell";

const inter = Inter({
    variable: "--font-inter",
    subsets: ["latin"],
    display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
    variable: "--font-mono",
    subsets: ["latin"],
    display: "swap",
});

export const metadata: Metadata = {
    title: "Gestão Patrimonial — Private Wealth",
    description: "Controle integrado de imóveis, empréstimos e capital em renda fixa.",
    manifest: "/manifest.json",
    icons: {
        icon: "/icons/icon-192.png",
        apple: "/icons/icon-192.png",
    },
    appleWebApp: {
        capable: true,
        statusBarStyle: "black-translucent",
        title: "Gestão Patrimonial",
    },
    other: {
        "mobile-web-app-capable": "yes",
    },
};

export const viewport: Viewport = {
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
    themeColor: "#090B10",
};

export default function RootLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {
    return (
        <html lang="pt-BR" data-theme="dark">
            <body className={`${inter.variable} ${jetbrainsMono.variable}`}>
                <ServiceWorkerRegister />
                <ToastProvider>
                    <AuthProvider>
                        <AppProvider>
                            <SystemHealthCheck />
                            <AppShell>{children}</AppShell>
                        </AppProvider>
                    </AuthProvider>
                </ToastProvider>
            </body>
        </html>
    );
}
