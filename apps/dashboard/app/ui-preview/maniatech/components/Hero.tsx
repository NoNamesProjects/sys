import './hero.css';

/**
 * Hero — full-width landing hero below the header.
 * Server component (no client state). Two-column layout: persuasive copy on
 * the left, a labelled photography placeholder on the right. Faithful to the
 * maniatech.gr vibe — lots of white space, crisp type, a single cyan accent.
 */
export function Hero() {
  return (
    <section className="mt-hero" aria-labelledby="mt-hero-title">
      <div className="mt-container mt-hero__inner">
        {/* LEFT — copy + actions */}
        <div className="mt-hero__copy">
          <p className="mt-hero__eyebrow">ΝΕΑ ΣΕΙΡΑ · ΑΚΟΥΣΤΙΚΑ</p>

          <h1 id="mt-hero-title" className="mt-hero__title">
            Ήχος που ξεχωρίζει.
            <span className="mt-hero__title-line">Τιμές που σε κερδίζουν.</span>
          </h1>

          <p className="mt-hero__sub">
            Ασύρματα ακουστικά, smartwatch και gadgets σε τιμές που δεν θα
            ξαναβρείς.
          </p>

          <div className="mt-hero__actions">
            <a className="mt-btn mt-btn--primary" href="#products">
              ΨΩΝΙΣΕ ΤΩΡΑ
            </a>
            <a className="mt-btn mt-btn--ghost" href="#products">
              Shop all
            </a>
          </div>
        </div>

        {/* RIGHT — media slot with floating sale badge */}
        <div className="mt-hero__media">
          <span className="mt-badge mt-hero__badge">Έως -60%</span>
          <figure className="mt-slot mt-hero__slot">
            Premium ασύρματα ακουστικά σε λευκό φόντο
          </figure>
        </div>
      </div>
    </section>
  );
}
