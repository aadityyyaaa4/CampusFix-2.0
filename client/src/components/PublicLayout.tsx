import { Link } from "wouter";
import { ArrowLeft, ArrowRight, Check, MapPin } from "lucide-react";

export function SiteHeader({
  mode = "home",
}: {
  mode?: "home" | "track";
}) {
  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <header className="topbar">
        <Link href="/" className="brand" aria-label="CampusFix home">
          <span className="brand-mark" aria-hidden="true">
            <MapPin size={18} strokeWidth={2.6} />
            <Check size={10} strokeWidth={3} />
          </span>
          <span>
            Campus<span className="brand-accent">Fix</span>
          </span>
        </Link>
        <nav className="topbar-right" aria-label="Primary navigation">
          {mode === "track" ? (
            <Link href="/" className="nav-link">
              <ArrowLeft size={14} aria-hidden="true" /> Report an issue
            </Link>
          ) : (
            <Link href="/track" className="nav-link">
              Track a report
            </Link>
          )}
          <Link href="/staff" className="nav-link nav-link-staff">
            Staff dashboard <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </nav>
      </header>
    </>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <Link href="/" className="brand brand-small">
        <span className="brand-mark" aria-hidden="true">
          <MapPin size={15} />
          <Check size={8} />
        </span>
        <span>
          Campus<span className="brand-accent">Fix</span>
        </span>
      </Link>
      <span>Campus operations, made clearer.</span>
      <Link href="/staff" className="footer-staff">
        For campus teams <ArrowRight size={13} aria-hidden="true" />
      </Link>
    </footer>
  );
}
