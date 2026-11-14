"use client";

import { ArrowUp, BookOpen, CircleAlert, LoaderCircle, Sparkles } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { StudentChatAnswer } from "@/components/student/chat-answer";
import { StudentLoginForm } from "@/components/student/login-form";
import { StudentProgressPanel } from "@/components/student/progress-panel";
import { StudentHeader } from "@/components/student/student-header";
import { StudentWaitingIndicator } from "@/components/student/waiting-indicator";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type {
  SessionStudent,
  StudentConsultaResponse,
  StudentProgressResponse,
} from "@/lib/smae/contracts";
import {
  parseSessionResponse,
  parseStudentConsultaResponse,
  parseStudentHistoryResponse,
  parseStudentProgressResponse,
} from "@/lib/ui/student-view";

type AssistantPayload = Pick<
  StudentConsultaResponse,
  "answer" | "concept" | "recommendation" | "sources"
>;

type StudentMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; response: AssistantPayload };

const SLOW_WAIT_DELAY_MS = 15_000;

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

export default function StudentHomePage() {
  const [student, setStudent] = useState<SessionStudent | null>(null);
  const [rutInput, setRutInput] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [pinRequired, setPinRequired] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);

  const [progress, setProgress] = useState<StudentProgressResponse | null>(null);
  const [progressError, setProgressError] = useState("");
  const [messages, setMessages] = useState<StudentMessage[]>([]);
  const [questionInput, setQuestionInput] = useState("");
  const [sending, setSending] = useState(false);
  const [slowWait, setSlowWait] = useState(false);
  const [chatError, setChatError] = useState("");

  const composerRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!sending) return;
    const timer = setTimeout(() => {
      setSlowWait(true);
    }, SLOW_WAIT_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [sending]);

  async function loadProgress() {
    setProgressError("");
    try {
      const response = await fetch("/api/student/progress", { cache: "no-store" });
      if (response.status === 401) {
        setStudent(null);
        setProgress(null);
        return;
      }
      const data = await readJsonRecord(response);
      const parsed = response.ok ? parseStudentProgressResponse(data) : null;
      if (parsed) {
        setProgress(parsed);
        return;
      }
      // Without this the panel would keep saying it is loading. The next
      // consultation refreshes the progress anyway.
      setProgressError(
        typeof data.error === "string"
          ? data.error
          : "No fue posible obtener tu progreso en este momento.",
      );
    } catch {
      setProgressError("No fue posible obtener tu progreso en este momento.");
    }
  }

  async function loadHistory() {
    try {
      const response = await fetch("/api/student/history", { cache: "no-store" });
      if (!response.ok) return;
      const data = await readJsonRecord(response);
      const parsed = parseStudentHistoryResponse(data);
      if (!parsed) return;
      const restored: StudentMessage[] = parsed.messages.map((item) => {
        if (item.role === "user") {
          return { role: "user", content: item.content };
        }
        return {
          role: "assistant",
          content: item.content,
          response: {
            answer: item.answer ?? item.content,
            concept: item.concept ?? null,
            recommendation: item.recommendation ?? null,
            sources: item.sources ?? [],
          },
        };
      });
      setMessages(restored);
    } catch {
      // History is optional on initial load.
    }
  }

  useEffect(() => {
    let active = true;

    async function checkSession() {
      try {
        const response = await fetch("/api/session", { cache: "no-store" });
        if (!active || !response.ok) return;
        const data = await readJsonRecord(response);
        if (!active) return;
        const session = parseSessionResponse(data);
        if (session) {
          setStudent(session.student);
          await Promise.all([loadProgress(), loadHistory()]);
        }
      } catch {
        // Without a session the login form stays visible.
      }
    }

    void checkSession();
    return () => {
      active = false;
    };
  }, []);

  function handleRutInputChange(value: string) {
    setRutInput(value);
    if (pinRequired) {
      setPinRequired(false);
      setPinInput("");
    }
  }

  async function handleLoginSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const rut = rutInput.trim();
    if (!rut || loginLoading) return;

    setLoginLoading(true);
    setLoginError("");

    try {
      const trimmedPin = pinInput.trim();
      const payload = pinRequired || trimmedPin ? { rut, pin: trimmedPin } : { rut };
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await readJsonRecord(response);

      if (!response.ok) {
        if (data.pinRequired === true) {
          setPinRequired(true);
        }
        setLoginError(
          typeof data.error === "string"
            ? data.error
            : "No fue posible iniciar sesión con ese RUT.",
        );
        return;
      }

      const session = parseSessionResponse(data);
      if (!session) {
        setLoginError("La respuesta de sesión no tiene el formato esperado.");
        return;
      }

      setStudent(session.student);
      setRutInput("");
      setPinInput("");
      setPinRequired(false);
      setMessages([]);
      setChatError("");
      await Promise.all([loadProgress(), loadHistory()]);
    } catch {
      setLoginError("No se pudo conectar con el servidor para iniciar sesión.");
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);

    try {
      await fetch("/api/session", { method: "DELETE" });
    } catch {
      // Clear client state even if network disconnects.
    } finally {
      setStudent(null);
      setProgress(null);
      setProgressError("");
      setMessages([]);
      setQuestionInput("");
      setChatError("");
      setLoggingOut(false);
    }
  }

  async function handleClearHistory() {
    if (sending) return;
    setChatError("");
    try {
      const response = await fetch("/api/student/history", { method: "DELETE" });
      if (response.status === 401) {
        setStudent(null);
        setProgress(null);
        setMessages([]);
        return;
      }
      if (response.ok) {
        setMessages([]);
      }
    } catch {
      setChatError("No se pudo iniciar una nueva conversación en este momento.");
    }
  }

  async function submitQuestion(rawQuestion: string, restoreInputOnError: boolean) {
    const question = rawQuestion.trim();
    if (!question || sending || !student) return;

    const previousMessages = messages;
    const userMessage: StudentMessage = { role: "user", content: question };
    setMessages([...previousMessages, userMessage]);
    if (restoreInputOnError) {
      setQuestionInput("");
    }
    setChatError("");
    setSlowWait(false);
    setSending(true);

    try {
      const response = await fetch("/api/student/consulta", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      const data = await readJsonRecord(response);

      if (response.status === 401) {
        setStudent(null);
        setProgress(null);
        setMessages([]);
        setLoginError(
          typeof data.error === "string"
            ? data.error
            : "Tu sesión expiró. Ingresa nuevamente con tu RUT.",
        );
        return;
      }

      if (!response.ok) {
        setMessages(previousMessages);
        if (restoreInputOnError) {
          setQuestionInput(question);
        }
        setChatError(
          typeof data.error === "string"
            ? data.error
            : "No fue posible procesar tu consulta en este momento.",
        );
        return;
      }

      const parsed = parseStudentConsultaResponse(data);
      if (!parsed) {
        setMessages(previousMessages);
        if (restoreInputOnError) {
          setQuestionInput(question);
        }
        setChatError("El servidor devolvió una respuesta con formato inesperado.");
        return;
      }

      setMessages([
        ...previousMessages,
        userMessage,
        {
          role: "assistant",
          content: parsed.answer,
          response: {
            answer: parsed.answer,
            concept: parsed.concept,
            recommendation: parsed.recommendation,
            sources: parsed.sources,
          },
        },
      ]);
      setProgress(parsed.progress);
      setProgressError("");
    } catch {
      setMessages(previousMessages);
      if (restoreInputOnError) {
        setQuestionInput(question);
      }
      setChatError("No se pudo contactar con el servicio. Verifica tu conexión.");
    } finally {
      setSending(false);
      setSlowWait(false);
    }
  }

  async function handleQuestionSubmit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    await submitQuestion(questionInput, true);
  }

  async function handleAskTopic(topicName: string) {
    await submitQuestion(`Explícame ${topicName}`, false);
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  }

  if (!student) {
    return (
      <main className="bridge-shell">
        <section className="bridge-frame student-login-frame" aria-label="SMAE — Ingreso estudiantil">
          <header className="bridge-header">
            <div className="bridge-brand">
              <div className="bridge-brand-mark" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <div>
                <p className="bridge-eyebrow">APOYO AL APRENDIZAJE DEL CURSO</p>
                <h1>SMAE</h1>
              </div>
            </div>
          </header>

          <div className="student-login-stage">
            <StudentLoginForm
              rut={rutInput}
              pin={pinInput}
              pinRequired={pinRequired}
              loading={loginLoading}
              error={loginError}
              onRutChange={handleRutInputChange}
              onPinChange={setPinInput}
              onSubmit={handleLoginSubmit}
            />
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="bridge-shell">
      <section className="bridge-frame student-workspace-frame" aria-label="SMAE — Portal del estudiante">
        <StudentHeader
          student={student}
          loggingOut={loggingOut}
          onLogout={() => void handleLogout()}
        />

        <div className="student-workspace-grid">
          <div className="student-chat-column">
            <div className="student-chat-toolbar">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={sending || messages.length === 0}
                onClick={() => void handleClearHistory()}
              >
                Nueva conversación
              </Button>
            </div>

            <div className="chat-stage" aria-live="polite" aria-busy={sending}>
              {messages.length === 0 && !sending ? (
                <div className="empty-chat">
                  <div className="empty-icon">
                    <Sparkles size={20} />
                  </div>
                  <p className="empty-kicker">CONSULTA ACADÉMICA</p>
                  <h2>¿Qué tema del curso quieres repasar?</h2>
                  <p className="empty-description">
                    Escribe tu duda sobre los contenidos del curso para recibir una explicación adaptada a tu avance y recomendaciones de estudio.
                  </p>
                </div>
              ) : (
                <div className="message-list">
                  {messages.map((message, index) => (
                    <article
                      className={`message-row is-${message.role}`}
                      key={`${message.role}-${index}`}
                    >
                      <div className="message-avatar" aria-hidden="true">
                        {message.role === "assistant" ? <BookOpen size={16} /> : <span>TÚ</span>}
                      </div>
                      <div className="message-body">
                        <div className="message-label">
                          {message.role === "user" ? "TÚ" : "SMAE"}
                        </div>
                        {message.role === "user" ? (
                          <p className="message-content">{message.content}</p>
                        ) : (
                          <StudentChatAnswer
                            answer={message.response.answer}
                            concept={message.response.concept}
                            recommendation={message.response.recommendation}
                            sources={message.response.sources}
                            disabled={sending}
                            onAskTopic={(name) => void handleAskTopic(name)}
                          />
                        )}
                      </div>
                    </article>
                  ))}
                  {sending && (
                    <div
                      className="message-row is-assistant"
                      aria-label="Preparando la respuesta de estudio"
                    >
                      <div className="message-avatar" aria-hidden="true">
                        <BookOpen size={16} />
                      </div>
                      <div className="message-body">
                        <div className="message-label">SMAE</div>
                        <StudentWaitingIndicator slow={slowWait} />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {chatError && (
              <div className="error-banner" role="alert">
                <CircleAlert size={16} />
                <span>{chatError}</span>
              </div>
            )}

            <form className="composer" ref={formRef} onSubmit={handleQuestionSubmit}>
              <Textarea
                ref={composerRef}
                value={questionInput}
                onChange={(event) => setQuestionInput(event.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder="Escribe tu pregunta sobre el curso…"
                aria-label="Pregunta del estudiante"
                rows={1}
                disabled={sending}
                className="composer-input"
              />
              <div className="composer-footer">
                <span className="composer-hint">
                  Enter para enviar · Shift + Enter para saltar línea
                </span>
                <Button type="submit" size="lg" disabled={!questionInput.trim() || sending}>
                  {sending ? <LoaderCircle className="spin" size={16} /> : <ArrowUp size={16} />}
                  <span>Enviar</span>
                </Button>
              </div>
            </form>
          </div>

          <StudentProgressPanel progress={progress} error={progressError} disabled={sending} onSelectConcept={(name) => void handleAskTopic(name)} />
        </div>
      </section>
    </main>
  );
}
