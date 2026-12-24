import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "SMAE — Administración",
  description: "Administración del modelo de lenguaje, los agentes, los estudiantes y los documentos del curso.",
};

export default function AdminLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
