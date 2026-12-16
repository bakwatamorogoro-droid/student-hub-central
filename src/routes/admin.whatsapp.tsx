import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/lib/toast";
import { buildMessages, chunk, renderMessage, type StudentForMessage } from "@/lib/whatsapp";
import {
  getWhatsappKey,
  setWhatsappKey,
  whatsappSend,
  whatsappStatus,
  type ConnectionStatus,
  type SendResult,
} from "@/lib/whatsappClient";
import { CheckCircle2, Loader2, MessageCircle, Send, XCircle } from "lucide-react";

export const Route = createFileRoute("/admin/whatsapp")({ component: Page });

const PAGE_SIZE = 1000;
const PER_REQUEST = 10;

const DEFAULT_TEMPLATE =
  "Habari {jina},\n\nKuna taarifa mpya kwenye Islamic Studies Test Online. Fungua tovuti uione: www.islamicstudiestest.online\n\nReg: {reg_no}";

const STATE_TEXT: Record<string, string> = {
  open: "Imeunganishwa — WhatsApp inafanya kazi",
  connecting: "Inaunganisha... subiri sekunde chache",
  close: "Haijaunganishwa — skani QR kwenye Evolution API",
  not_configured: "Server haijawekwa bado (EVOLUTION_API_URL haipo)",
  admin_key_not_set: "Admin key haijawekwa kwenye Vercel",
  unauthorized: "Admin key si sahihi",
  unreachable: "Server ya Evolution haipatikani",
};

async function loadStudents(): Promise<StudentForMessage[]> {
  const rows: StudentForMessage[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("students")
      .select("reg_no,full_name,phone,course,semina,student_group")
      .order("reg_no")
      .range(from, from + PAGE_SIZE - 1);
    if (error || !data?.length) break;
    rows.push(...(data as StudentForMessage[]));
    if (data.length < PAGE_SIZE) break;
  }
  return rows;
}

function Page() {
  const [students, setStudents] = useState<StudentForMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [semina, setSemina] = useState("");
  const [group, setGroup] = useState("");
  const [template, setTemplate] = useState(DEFAULT_TEMPLATE);
  const [adminKey, setAdminKey] = useState("");
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState<(SendResult & { name?: string })[]>([]);

  useEffect(() => {
    setAdminKey(getWhatsappKey());
    loadStudents()
      .then(setStudents)
      .finally(() => setLoading(false));
  }, []);

  const seminaz = useMemo(
    () => Array.from(new Set(students.map((s) => s.semina).filter(Boolean))).sort() as string[],
    [students],
  );
  const groups = useMemo(
    () =>
      Array.from(new Set(students.map((s) => s.student_group).filter(Boolean))).sort() as string[],
    [students],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return students.filter((s) => {
      if (semina && s.semina !== semina) return false;
      if (group && s.student_group !== group) return false;
      if (!q) return true;
      return (
        s.reg_no.toLowerCase().includes(q) ||
        s.full_name.toLowerCase().includes(q) ||
        (s.phone ?? "").includes(q)
      );
    });
  }, [students, query, semina, group]);

  const prepared = useMemo(() => buildMessages(filtered, template), [filtered, template]);
  const sample = filtered[0];

  const check = async () => {
    setChecking(true);
    const next = await whatsappStatus();
    setChecking(false);
    setStatus(next);
    if (next.connected) toast.success("WhatsApp imeunganishwa");
    else toast.warning(STATE_TEXT[next.state] ?? `Hali: ${next.state}`);
  };

  const run = async (dryRun: boolean) => {
    if (!template.trim()) return toast.error("Andika ujumbe kwanza");
    if (prepared.messages.length === 0)
      return toast.error("Hakuna namba sahihi kwa wanafunzi waliochaguliwa");
    if (!dryRun && !status?.connected) {
      toast.error("Bonyeza 'Angalia muunganisho' kwanza — WhatsApp haijaunganishwa");
      return;
    }

    const batchId = crypto.randomUUID();
    const batches = chunk(prepared.messages, PER_REQUEST);
    setSending(true);
    setResults([]);
    setProgress({ done: 0, total: prepared.messages.length });

    const collected: (SendResult & { name?: string })[] = [];
    for (const batch of batches) {
      const { results: part, error } = await whatsappSend(
        batch.map((m) => ({ to: m.to, text: m.text })),
        dryRun,
      );
      if (error) {
        toast.error(`Kundi limeshindikana: ${error}`);
        break;
      }
      for (const item of part) {
        const source = batch.find((m) => m.to === item.to);
        collected.push({ ...item, name: source?.full_name });
      }
      setResults([...collected]);
      setProgress((p) => ({ ...p, done: p.done + batch.length }));
    }

    setSending(false);

    const failed = collected.filter((r) => !r.ok).length;
    if (dryRun) {
      toast.success(`Jaribio: ${collected.length} ujumbe tayari kutuma (hakuna uliotumwa)`);
    } else {
      toast.success(
        `Zimetumwa ${collected.length - failed}, zimeshindikana ${failed}.` +
          (prepared.skipped.length ? ` Walirukwa ${prepared.skipped.length} (hakuna namba).` : ""),
      );
    }

    if (!dryRun && collected.length) {
      const { error } = await (supabase as any).from("whatsapp_messages").insert(
        collected.map((r) => {
          const source = prepared.messages.find((m) => m.to === r.to);
          return {
            reg_no: source?.reg_no ?? null,
            full_name: source?.full_name ?? null,
            phone: r.to,
            message: source?.text ?? "",
            status: r.ok ? "sent" : "failed",
            error: r.error ?? null,
            batch_id: batchId,
          };
        }),
      );
      if (error) toast.warning(`Kumbukumbu haijahifadhiwa: ${error.message}`);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <MessageCircle className="h-5 w-5 text-primary" />
        <h1 className="text-xl font-semibold">WhatsApp kwa Wanafunzi</h1>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            Muunganisho
            {status && (
              <Badge variant={status.connected ? "default" : "secondary"}>
                {status.connected ? "Imeunganishwa" : (STATE_TEXT[status.state] ?? status.state)}
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
            <div className="flex-1">
              <Label>Admin key</Label>
              <Input
                type="password"
                value={adminKey}
                onChange={(e) => setAdminKey(e.target.value)}
                onBlur={() => setWhatsappKey(adminKey)}
                placeholder="Neno la siri lililowekwa kwenye Vercel"
              />
            </div>
            <Button variant="outline" onClick={check} disabled={checking}>
              {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : "Angalia muunganisho"}
            </Button>
          </div>
          {status?.instance && (
            <p className="text-xs text-muted-foreground">Instance: {status.instance}</p>
          )}
          {status && !status.connected && status.state !== "open" && (
            <div className="rounded-md border bg-muted/40 p-3 text-xs space-y-1">
              <p className="font-medium">Jinsi ya kuunganisha (mara moja tu)</p>
              <p>
                1. Weka Evolution API kwenye server yoyote (VPS, Render, Railway) — Docker:
                <code className="block mt-1 whitespace-pre-wrap rounded bg-background p-2">
                  {`docker run -d --name evolution -p 8080:8080 \\\n  -e AUTHENTICATION_API_KEY=<funguo> \\\n  -e DATABASE_PROVIDER=postgresql \\\n  -e DATABASE_CONNECTION_URI=<postgres-url> \\\n  atendai/evolution-api:v2.2.3`}
                </code>
              </p>
              <p>
                2. Weka Vercel env: <code>EVOLUTION_API_URL</code>, <code>EVOLUTION_API_KEY</code>,{" "}
                <code>EVOLUTION_INSTANCE</code>, <code>WHATSAPP_ADMIN_KEY</code>.
              </p>
              <p>
                3. Tengeneza instance na skani QR kwa WhatsApp ya simu (Evolution → Manager → QR).
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Wapokeaji</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <Input
              placeholder="Tafuta jina / reg / namba"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={semina}
              onChange={(e) => setSemina(e.target.value)}
            >
              <option value="">Semina zote</option>
              {seminaz.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <select
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={group}
              onChange={(e) => setGroup(e.target.value)}
            >
              <option value="">Group zote</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
          <p className="text-xs text-muted-foreground">
            {loading
              ? "Inapakia wanafunzi..."
              : `${filtered.length} wanafunzi wamechaguliwa · ${prepared.messages.length} wana namba sahihi · ${prepared.skipped.length} hawana`}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Ujumbe</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Textarea
            rows={6}
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            placeholder={DEFAULT_TEMPLATE}
          />
          <div className="flex flex-wrap gap-1 text-xs">
            {["{jina}", "{reg_no}", "{kozi}", "{semina}", "{group}"].map((token) => (
              <button
                key={token}
                type="button"
                className="rounded border px-2 py-0.5 hover:bg-muted"
                onClick={() => setTemplate((t) => `${t} ${token}`)}
              >
                {token}
              </button>
            ))}
          </div>
          {sample && (
            <div className="rounded-md border bg-muted/40 p-3">
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                Onyesho kwa {sample.full_name}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm">{renderMessage(template, sample)}</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => run(true)} disabled={sending}>
              Jaribio (hakuna kutuma)
            </Button>
            <Button onClick={() => run(false)} disabled={sending || !prepared.messages.length}>
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              <span className="ml-2">
                Tuma {prepared.messages.length ? `(${prepared.messages.length})` : ""}
              </span>
            </Button>
          </div>
          {sending && (
            <p className="text-xs text-muted-foreground">
              {progress.done} / {progress.total} zimetumwa...
            </p>
          )}
        </CardContent>
      </Card>

      {results.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Matokeo</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 max-h-80 overflow-auto">
            {results.map((r) => (
              <div key={r.to + (r.error ?? "")} className="flex items-start gap-2 text-xs">
                {r.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-green-600 mt-0.5" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-destructive mt-0.5" />
                )}
                <span className="font-mono">{r.to}</span>
                <span className="text-muted-foreground">{r.name}</span>
                {r.error && <span className="text-destructive">{r.error}</span>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
