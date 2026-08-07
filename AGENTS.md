# AGENTS.md

## Zweck

NeMa (von **Ne**twork**Ma**rketing) ist ein lightweight CRM / Kontaktmanagement-Tool für Network-Marketing, orientiert an der Contacts-App von Android. Kernfunktionen: Kontakte anlegen/bearbeiten/löschen, Volltextsuche, Tag-Filter sowie Sponsor/Downline-Beziehungen (Upline-Hierarchie), Wiedervorlage von Kontakten / Erinnerungsfunktion.

## Tech Stack

| Bereich         | Technologie                               |
| --------------- | ----------------------------------------- |
| Build / Dev     | Vite, TypeScript                          |
| Framework       | React                                     |
| Routing         | React Router (SPA, BrowserRouter)         |
| UI              | Material UI (MUI) + Emotion               |
| PWA / Offline   | Serwist                                   |
| Native App      | Capacitor (Android + iOS)                 |
| Cloud Storage   | Supabase (DB + Storage + Auth + Realtime) |
| Package Manager | pnpm                                      |

### PWA / Offline

- Service Worker: `src/sw.ts` (Serwist)
- Precacht alle statischen Assets aus `dist/`
- Runtime-Caching via `defaultCache` (aus `@serwist/vite/worker`)

### Capacitor

- Graceful Degradation: `Capacitor.isNativePlatform()` entscheidet ob Telefonbuch-Sync aktiv ist

### Supabase (Cloud Sync)

- Supabase = Master-Datenbank
- IndexedDB = lokaler Cache (Offline-Fähigkeit)
- Sync-Strategie: 3-Way-Merge, pro Attribut, last-write-wins anhand `updated_at` Timestamp
- Profilbilder: Supabase Storage (`avatars/<contact-id>.jpg`), client-side resize auf 256×256 vor Upload
- Auth: Supabase Auth (Email + Passwort, "Passwort vergessen" Funktion)
- Realtime: Supabase Realtime für Live-Updates über mehrere Geräte

### Branches & Deployments

| Branch | Deployment                      |
| ------ | ------------------------------- |
| `main` | https://nema-app.pages.dev/     |
| `dev`  | https://dev.nema-app.pages.dev/ |

Build läuft in GitHub Actions, Deploy via Wrangler nach Cloudflare Pages.
Supabase URL/Key kommen aus GitHub Secrets (nie im Code hardcoden).

**Workflow:** Feature-Branches werden **immer per Pull Request gegen `dev`** gemerged (nicht direkt gegen `main`). Squash-Merge, Branch danach löschen. `main` wird nur über PRs von `dev` aktualisiert (Release).

**Supabase-Migrationen** (`supabase/migrations/*.sql`) werden **nicht** automatisch durch CI ausgeführt — der Deploy-Workflow migriert die DB nicht. Migrationen müssen **manuell** angewandt werden (`supabase db push` oder SQL in der Supabase Console), und zwar **pro Environment separat** (dev-DB und prod-DB sind getrennte Projekte).

## Wichtige Konventionen

- Die Anwendungssprache ist Deutsch. I18n wird vorerst nicht implementiert.
- Die Implementationssprache ist Englisch. Alle Kommentare und Variablenbezeichnungen sind in Englisch. Dokumentation wie README.md und dieses Dokument sind aber in Deutsch.
- Tag-Filterung: UND-Verknüpfung (alle gewählten Tags müssen vorhanden sein)
- Suche: Volltext über Name, Firma, Telefon, E-Mail, Tags
- **Dependencies exakt pinnen** — in `package.json` keine Range-Präfixe (`^`, `~`), immer exakte Versionen, wegen reproduzierbarer Builds. `saveExact: true` ist in `pnpm-workspace.yaml` gesetzt, d.h. `pnpm add <pkg>` pinnt bereits exakt (kein `-E` nötig).

## Repo-eigene Skills

Skills unter `.agents/skills/` vor jeder Aufgabe berücksichtigen:

1. Die `SKILL.md` jedes Skills lesen (nur Frontmatter/Header + "When to Apply")
2. Bei passendem Match: nur die relevanten Rule-Dateien vollständig lesen
3. Nie blind alle Rules laden — nur was zum aktuellen Task passt

Verfügbare Skills:

- `.agents/skills/vercel-react-best-practices/` — React-Performance-Patterns (Rendering, Rerender, Async, Bundle, JS, Server)
- `.agents/skills/frontend-design/` — UI/Design-Konventionen

## Git / GitHub Workflow

- **Squash-Merge** für Feature-Branches auf `dev`.
- **Branch nach Merge löschen** — beim Mergen via API immer direkt danach `DELETE /repos/{owner}/{repo}/git/refs/heads/{branch}` aufrufen.

## E2E Tests (Playwright)

- **Lokal vor jedem Commit ausführen:** `pnpm test:e2e`. Das OpenClaw-Container-Image (`…-browser`-Variante) bringt Chromium samt System-Libs und Fonts mit; die früher nötigen `PLAYWRIGHT_BROWSERS_PATH`/`LD_LIBRARY_PATH`/`FONTCONFIG_FILE`-Workarounds entfallen. Läuft parallel ein anderer Dev-Server auf dem Default-Port 5173, per `E2E_PORT` ausweichen (z.B. `E2E_PORT=5273 pnpm test:e2e`).
- **Page Objects** — immer! Alle UI-Elemente und Interaktionen in Page Object Classes kapseln (`e2e/pages/`). Nie direkt Locatoren im Test-Code verwenden.
- **Keine individuellen Timeouts** bei `expect()`/`waitFor()` — immer den konfigurierten Default-Timeout von Playwright verwenden. Ausnahmen nur wenn fachlich begründet und kommentiert.
- Test-Beschreibungen (`describe`, `test`) immer auf Englisch.
- UI-Text in Locatoren (Labels, Button-Namen etc.) bleibt Deutsch — das ist die App-Sprache.
- **Formulartests — minimal + maximal:** Jeder E2E-Test für ein Formular muss zwei Varianten abdecken: einmal mit Mindestbefüllung (nur Pflichtfelder) und einmal mit vollständiger Befüllung aller Felder. Beide Einträge werden im selben Test angelegt und anschließend gemeinsam geprüft (Liste, Sortierung, Detailansicht).

## Entwicklungsrichtlinien

- React-Komponenten für Pages sollten klein gehalten werden, nicht groß und monolithisch. Eine Page besteht aus mehreren Komponenten. Komponenten sollen möglichs wiederverwendet werden.
- React-Komponenten sollten immer unter `src/components/` abgelegt werden. Zusammenhängende Komponenten sollten in Unterordnern unter `src/components/` abgelegt werden.
- Jede React-Komponente sollte immer durch einen Test abgesichert werden.
