import type { ReactNode } from "react";
import { addressLink, short, txLink, type BountyStatus } from "@/lib/fixproof";

export function TxLink({ hash, label }: { hash: string; label?: string }) {
  return (
    <a className="hash" href={txLink(hash)} target="_blank" rel="noreferrer">
      {label ? `${label} ` : ""}
      <span className="mono">{short(hash, 10, 6)}</span>
      <span className="sr-only"> (opens the transaction in the Aevum explorer, new tab)</span>
    </a>
  );
}

export function AddrLink({ addr }: { addr: string }) {
  return (
    <a className="hash" href={addressLink(addr)} target="_blank" rel="noreferrer">
      <span className="mono">{short(addr, 6, 4)}</span>
      <span className="sr-only"> (opens the address in the Aevum explorer, new tab)</span>
    </a>
  );
}

export function Chip({ status, slashed }: { status: BountyStatus | "Slashed"; slashed?: boolean }) {
  const s = slashed ? "Slashed" : status;
  return <span className={`chip chip-${s.toLowerCase()}`}>{s}</span>;
}

export function Note({ tone, children }: { tone: "error" | "info" | "ok" | "warn"; children: ReactNode }) {
  return (
    <p className={`note note-${tone}`} role={tone === "error" ? "alert" : "status"}>
      {children}
    </p>
  );
}

export function Panel({ id, title, desc, children, className }: { id: string; title: string; desc?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className ?? ""}`} aria-labelledby={`${id}-h`} id={id}>
      <header className="panel-head">
        <h2 id={`${id}-h`}>{title}</h2>
        {desc && <p className="panel-desc">{desc}</p>}
      </header>
      {children}
    </section>
  );
}
