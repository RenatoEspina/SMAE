"use client";

import { ArrowLeft, KeyRound, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

import { AdminTokenDialog } from "@/components/admin/admin-token-dialog";
import { CourseContentsContainer } from "@/components/admin/course-contents-container";
import { StudentsContainer } from "@/components/admin/students-container";
import { Button } from "@/components/ui/button";
import { authHeaders, readStoredAdminToken, useAdminToken } from "@/hooks/use-admin-token";

async function readJsonRecord(response: Response): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Thin administration page composing `StudentsContainer` (/api/admin/students,
 * /progress) and `CourseContentsContainer` (/api/admin/course,
 * /api/admin/documents, /api/admin/knowledge).
 */
export default function AdminStudentsPage() {
  const adminToken = useAdminToken();
  const [refreshTick, setRefreshTick] = useState(0);

  async function checkConfig(currentToken: string) {
    try {
      const configRes = await fetch("/api/config", {
        headers: authHeaders(currentToken),
        cache: "no-store",
      });
      const configData = await readJsonRecord(configRes);
      const requiresAuth = configData.authRequired === true;
      adminToken.setAuthRequired(requiresAuth);

      if (requiresAuth && !currentToken) {
        adminToken.setShowTokenDialog(true);
      }
    } catch {
      // Containers handle their own request errors.
    }
  }

  useEffect(() => {
    const initialToken = readStoredAdminToken();
    void checkConfig(initialToken);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleManualRefresh() {
    setRefreshTick((tick) => tick + 1);
  }

  async function handleSaveToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextToken = adminToken.tokenDraft.trim();
    if (!nextToken) {
      adminToken.setTokenError("Escribe la clave de acceso.");
      return;
    }

    const applied = adminToken.applyToken(nextToken);
    adminToken.setShowTokenDialog(false);
    await checkConfig(applied);
    setRefreshTick((tick) => tick + 1);
  }

  return (
    <main className="bridge-shell admin-shell">
      <section
        className="bridge-frame admin-frame"
        aria-label="SMAE — Administración de estudiantes y curso"
      >
        <header className="bridge-header">
          <div className="bridge-brand">
            <div className="bridge-brand-mark" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div>
              <p className="bridge-eyebrow">GESTIÓN ACADÉMICA Y DOCUMENTAL</p>
              <h1>SMAE · Estudiantes y Contenidos</h1>
            </div>
          </div>

          <div className="bridge-header-actions">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleManualRefresh}
            >
              <RefreshCw size={14} />
              <span>Actualizar</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => adminToken.setShowTokenDialog(true)}
            >
              <KeyRound size={14} />
              <span>Clave</span>
            </Button>

            <Link href="/admin" className="admin-nav-link">
              <ArrowLeft size={14} />
              <span>LLM y agentes</span>
            </Link>
          </div>
        </header>

        <div className="admin-scroll-body">
          <StudentsContainer
            token={adminToken.token}
            refreshTick={refreshTick}
            onUnauthorized={adminToken.handleUnauthorized}
          />

          <CourseContentsContainer
            token={adminToken.token}
            refreshTick={refreshTick}
            onUnauthorized={adminToken.handleUnauthorized}
          />
        </div>
      </section>

      <AdminTokenDialog
        open={adminToken.showTokenDialog}
        tokenDraft={adminToken.tokenDraft}
        tokenError={adminToken.tokenError}
        onOpenChange={adminToken.setShowTokenDialog}
        onTokenDraftChange={adminToken.setTokenDraft}
        onSubmit={handleSaveToken}
      />
    </main>
  );
}
