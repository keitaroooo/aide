import { Link } from "react-router-dom";

export function AppHeader() {
  return (
    <header className="app-header">
      <div className="app-header__inner">
        <Link className="app-header__brand" to="/" aria-label="Aide ホーム">
          <img className="app-header__mark" src="/keitaroooo.svg" alt="" width={28} height={28} />
          <span>Aide</span>
        </Link>
      </div>
    </header>
  );
}
