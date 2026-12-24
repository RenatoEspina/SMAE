"use client";

import { useEffect, useState, type FormEvent } from "react";

import { CourseContentsPanel } from "@/components/admin/course-contents";
import { authHeaders } from "@/hooks/use-admin-token";
import type {
  AdminCourseResponse,
  CourseDocument,
  KnowledgeStrategy,
} from "@/lib/smae/contracts";
import { parseAdminCourse } from "@/lib/ui/admin-view";

export interface CourseContentsContainerProps {
  token: string;
  refreshTick: number;
  onUnauthorized: (message?: string) => void;
}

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

function parseCourseDocuments(value: unknown): CourseDocument[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .filter(
      (item) =>
        typeof item.id === "string" &&
        typeof item.name === "string" &&
        typeof item.partId === "string",
    )
    .map((item) => ({
      id: item.id as string,
      name: item.name as string,
      partId: item.partId as string,
      pages: typeof item.pages === "number" ? item.pages : 1,
      chunks: typeof item.chunks === "number" ? item.chunks : 0,
      characters: typeof item.characters === "number" ? item.characters : 0,
      embeddingModel: typeof item.embeddingModel === "string" ? item.embeddingModel : null,
      createdAt: typeof item.createdAt === "number" ? item.createdAt : 0,
    }));
}

export function CourseContentsContainer({
  token,
  refreshTick,
  onUnauthorized,
}: CourseContentsContainerProps) {
  const [course, setCourse] = useState<AdminCourseResponse | null>(null);
  const [documents, setDocuments] = useState<CourseDocument[]>([]);
  const [strategy, setStrategy] = useState<KnowledgeStrategy>("rag");
  const [selectedPartId, setSelectedPartId] = useState("");
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [savingStrategy, setSavingStrategy] = useState(false);
  const [contentError, setContentError] = useState("");
  const [loadError, setLoadError] = useState("");

  async function loadCourseContents() {
    try {
      const headers = authHeaders(token);
      const [courseRes, docsRes, knowledgeRes] = await Promise.all([
        fetch("/api/admin/course", { headers, cache: "no-store" }),
        fetch("/api/admin/documents", { headers, cache: "no-store" }),
        fetch("/api/admin/knowledge", { headers, cache: "no-store" }),
      ]);

      if (
        courseRes.status === 401 ||
        docsRes.status === 401 ||
        knowledgeRes.status === 401
      ) {
        onUnauthorized("Introduce una clave de administración válida.");
        return;
      }

      const failedRes = [courseRes, docsRes, knowledgeRes].find((res) => !res.ok);
      if (failedRes) {
        const data = await readJsonRecord(failedRes);
        const detail = typeof data.error === "string" ? ` ${data.error}` : "";
        setLoadError(
          `No fue posible cargar los contenidos del curso (HTTP ${failedRes.status}).${detail}`,
        );
      } else {
        setLoadError("");
      }

      if (courseRes.ok) {
        const data = await readJsonRecord(courseRes);
        const parsedCourse = parseAdminCourse(data);
        if (parsedCourse) {
          setCourse(parsedCourse);
          setSelectedPartId((current) =>
            current && parsedCourse.parts.some((p) => p.id === current)
              ? current
              : (parsedCourse.parts[0]?.id ?? ""),
          );
        }
      }

      if (docsRes.ok) {
        const data = await readJsonRecord(docsRes);
        setDocuments(parseCourseDocuments(data.documents));
      }

      if (knowledgeRes.ok) {
        const data = await readJsonRecord(knowledgeRes);
        if (data.strategy === "rag" || data.strategy === "cag") {
          setStrategy(data.strategy);
        }
      }
    } catch {
      setLoadError("No fue posible cargar los contenidos del curso (error de red).");
    }
  }

  useEffect(() => {
    let active = true;

    async function bootstrap() {
      if (!active) return;
      await loadCourseContents();
    }

    void bootstrap();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, refreshTick]);

  async function handleUploadDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (uploading || !selectedPartId) return;

    const formElement = event.currentTarget;
    const fileInput = formElement.elements.namedItem("file") as HTMLInputElement | null;
    const file = fileInput?.files?.[0];
    if (!file) {
      setContentError("Selecciona un archivo PDF para subir.");
      return;
    }

    setUploading(true);
    setContentError("");

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("partId", selectedPartId);

      const response = await fetch("/api/admin/documents", {
        method: "POST",
        headers: authHeaders(token),
        body: formData,
      });
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        onUnauthorized();
        return;
      }

      if (!response.ok) {
        setContentError(
          typeof data.error === "string" ? data.error : "No fue posible cargar el documento PDF.",
        );
        return;
      }

      formElement.reset();
      await loadCourseContents();
    } catch {
      setContentError("No se pudo contactar con /api/admin/documents.");
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteDocument(documentId: string) {
    setDeletingId(documentId);
    setContentError("");

    try {
      const response = await fetch(
        `/api/admin/documents/${encodeURIComponent(documentId)}`,
        {
          method: "DELETE",
          headers: authHeaders(token),
        },
      );
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        onUnauthorized();
        return;
      }

      if (!response.ok) {
        setContentError(
          typeof data.error === "string"
            ? data.error
            : "No fue posible eliminar el documento.",
        );
        return;
      }

      await loadCourseContents();
    } catch {
      setContentError("No se pudo eliminar el documento.");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleStrategyChange(nextStrategy: KnowledgeStrategy) {
    if (savingStrategy || nextStrategy === strategy) return;
    setSavingStrategy(true);
    setContentError("");

    try {
      const response = await fetch("/api/admin/knowledge", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(token),
        },
        body: JSON.stringify({ strategy: nextStrategy }),
      });
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        onUnauthorized();
        return;
      }

      if (!response.ok) {
        setContentError(
          typeof data.error === "string"
            ? data.error
            : "No fue posible cambiar la estrategia de conocimiento.",
        );
        return;
      }

      setStrategy(nextStrategy);
    } catch {
      setContentError("Error de red al guardar la estrategia de conocimiento.");
    } finally {
      setSavingStrategy(false);
    }
  }

  return (
    <CourseContentsPanel
      course={course}
      documents={documents}
      selectedPartId={selectedPartId}
      uploading={uploading}
      deletingId={deletingId}
      strategy={strategy}
      savingStrategy={savingStrategy}
      error={contentError}
      loadError={loadError}
      onRetry={() => void loadCourseContents()}
      onPartChange={setSelectedPartId}
      onUpload={handleUploadDocument}
      onDeleteDocument={(id) => void handleDeleteDocument(id)}
      onStrategyChange={(next) => void handleStrategyChange(next)}
    />
  );
}
