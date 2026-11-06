import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SMAE — Gestor de vLLM y agentes de apoyo estudiantil",
  description: "Gestor de vLLM con RAG sobre PDF para el Sistema Multi-Agente de apoyo Estudiantil.",
  other: {
    "codex-preview": "development",
  },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es">
      <body className="antialiased">{children}</body>
    </html>
  );
}
