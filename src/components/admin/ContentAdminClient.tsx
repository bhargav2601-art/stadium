"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AlertBanner, Card } from "@/components/ui/primitives";

type FacilityContentRow = {
  id: string;
  kind: string;
  name: string;
  summary: string;
  description: string;
  imageUrl: string;
};

export function ContentAdminClient({
  settings,
  facilities,
}: {
  settings: Record<string, string>;
  facilities: FacilityContentRow[];
}) {
  const router = useRouter();
  const [siteValues, setSiteValues] = useState<Record<string, string>>({
    "stadium.name": settings["stadium.name"] ?? "",
    "stadium.tagline": settings["stadium.tagline"] ?? "",
    "stadium.banner_title": settings["stadium.banner_title"] ?? "",
    "stadium.banner_body": settings["stadium.banner_body"] ?? "",
    "stadium.hero_image_url": settings["stadium.hero_image_url"] ?? "",
    "stadium.address": settings["stadium.address"] ?? "",
    "stadium.phone": settings["stadium.phone"] ?? "",
    "stadium.email": settings["stadium.email"] ?? "",
    "stadium.operating_hours": settings["stadium.operating_hours"] ?? "",
    "stadium.hours_note": settings["stadium.hours_note"] ?? "",
    "stadium.social_instagram": settings["stadium.social_instagram"] ?? "",
    "stadium.social_youtube": settings["stadium.social_youtube"] ?? "",
    "stadium.social_x": settings["stadium.social_x"] ?? "",
  });
  const [facilityEdits, setFacilityEdits] = useState<Record<string, { summary: string; description: string; imageUrl: string }>>(
    Object.fromEntries(
      facilities.map((f) => [
        f.kind,
        { summary: f.summary, description: f.description, imageUrl: f.imageUrl },
      ]),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  async function saveWebsiteSettings(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entries: siteValues }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Could not save content." });
        return;
      }
      setFeedback({ tone: "success", text: "Public website content updated cleanly." });
      router.refresh();
    } catch {
      setFeedback({ tone: "error", text: "Network error." });
    } finally {
      setBusy(false);
    }
  }

  async function saveFacilityContent(kind: string) {
    setFeedback(null);
    setBusy(true);
    try {
      const entry = facilityEdits[kind];
      const res = await fetch(`/api/admin/facilities/${kind}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          summary: entry?.summary,
          description: entry?.description,
          imageUrl: entry?.imageUrl?.trim() || null,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Could not update facility content." });
        return;
      }
      setFeedback({ tone: "success", text: `Saved ${kind.replace("_", " ")} public description & photo.` });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const FIELD_LABELS: Array<[string, string, string]> = [
    ["stadium.name", "Stadium Name", "Anil Kumble Stadium"],
    ["stadium.tagline", "Homepage Tagline", "Play Together. Stay Active."],
    ["stadium.banner_title", "Homepage Banner Title (optional)", "Notice / Tournament Alert"],
    ["stadium.banner_body", "Homepage Banner Body (optional)", "Registration details or floor notice"],
    ["stadium.hero_image_url", "Hero Photo URL (/images/... or https://...)", "/images/hero-badminton.jpg"],
    ["stadium.address", "Stadium Address", "Physical venue address"],
    ["stadium.phone", "Desk Phone", "+91 ..."],
    ["stadium.email", "Support Email", "desk@example.com"],
    ["stadium.operating_hours", "Operating Hours Summary", "Daily 05:30 – 22:00 IST"],
    ["stadium.hours_note", "Footer Hours Notice", "Operating guidance"],
    ["stadium.social_instagram", "Instagram URL (optional)", "https://instagram.com/..."],
    ["stadium.social_youtube", "YouTube URL (optional)", "https://youtube.com/..."],
    ["stadium.social_x", "X / Twitter URL (optional)", "https://x.com/..."],
  ];

  return (
    <div className="space-y-6">
      {feedback ? (
        <AlertBanner tone={feedback.tone === "error" ? "error" : "success"} title={feedback.text} />
      ) : null}

      <Card className="space-y-4">
        <h2 className="text-lg font-bold text-[var(--navy-900)]">Homepage, Contact & Footer Content</h2>
        <form onSubmit={saveWebsiteSettings} className="space-y-3">
          <div className="grid gap-3 md:grid-cols-2">
            {FIELD_LABELS.map(([key, label, placeholder]) => (
              <label key={key} className="block text-xs font-semibold text-slate-700">
                {label}
                <input
                  type="text"
                  value={siteValues[key] ?? ""}
                  onChange={(e) => setSiteValues((prev) => ({ ...prev, [key]: e.target.value }))}
                  placeholder={placeholder}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm font-normal"
                />
              </label>
            ))}
          </div>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[42px] rounded-xl bg-[var(--stadium-blue)] px-5 text-sm font-semibold text-white hover:bg-[var(--stadium-blue-hover)]"
          >
            Save Website Content
          </button>
        </form>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {facilities.map((f) => {
          const entry = facilityEdits[f.kind] ?? { summary: "", description: "", imageUrl: "" };
          return (
            <Card key={f.id} className="space-y-3">
              <h3 className="text-base font-bold text-[var(--navy-900)]">{f.name}</h3>
              <label className="block text-xs font-semibold text-slate-700">
                Short Summary
                <input
                  type="text"
                  value={entry.summary}
                  onChange={(e) =>
                    setFacilityEdits((prev) => ({
                      ...prev,
                      [f.kind]: { ...entry, summary: e.target.value },
                    }))
                  }
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm font-normal"
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                Photograph URL (/images/... or https://...)
                <input
                  type="text"
                  value={entry.imageUrl}
                  onChange={(e) =>
                    setFacilityEdits((prev) => ({
                      ...prev,
                      [f.kind]: { ...entry, imageUrl: e.target.value },
                    }))
                  }
                  placeholder="/images/badminton.jpg"
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm font-normal"
                />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                Full Description
                <textarea
                  rows={2}
                  value={entry.description}
                  onChange={(e) =>
                    setFacilityEdits((prev) => ({
                      ...prev,
                      [f.kind]: { ...entry, description: e.target.value },
                    }))
                  }
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm font-normal"
                />
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() => saveFacilityContent(f.kind)}
                className="min-h-[38px] rounded-xl bg-[var(--navy-900)] px-4 text-xs font-semibold text-white hover:bg-[var(--stadium-blue)]"
              >
                Save {f.name} Content
              </button>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
