import type { AdminCourseResponse, CoursePart } from "@/lib/smae/contracts";

/** Reads a GET /api/admin/course body for both admin pages; null when it is not one. */
export function parseAdminCourse(value: unknown): AdminCourseResponse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.course !== "string" || !Array.isArray(record.parts)) return null;

  const parts: Array<CoursePart & { documents: number }> = record.parts
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .filter((item) => typeof item.id === "string" && typeof item.name === "string")
    .map((item) => ({
      id: item.id as string,
      name: item.name as string,
      documents: typeof item.documents === "number" ? item.documents : 0,
      concepts: Array.isArray(item.concepts)
        ? item.concepts
            .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object")
            .filter((c) => typeof c.id === "string" && typeof c.name === "string")
            .map((c) => ({ id: c.id as string, name: c.name as string }))
        : [],
    }));

  return { course: record.course, parts };
}
