import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  // The root metadata is what the student chat at / shows: no agents or
  // infrastructure (S1). The /admin pages set their own in app/admin/layout.tsx.
  title: "SMAE — Apoyo al aprendizaje del curso",
  description: "Consultas de estudio y progreso por parte del curso.",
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
