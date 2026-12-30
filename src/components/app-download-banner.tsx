import './app-download-banner.css';

const PLAY_STORE_LINK = `https://wa.me/919242427072?text=${encodeURIComponent('Hello Osudh24, please share the Android app download link.')}`;
const APP_STORE_LINK = `https://wa.me/919242427072?text=${encodeURIComponent('Hello Osudh24, please share the iOS app download link.')}`;

function GooglePlayBadgeIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#34A853" d="M3.6 2.3a1.5 1.5 0 0 0-.6 1.2v17a1.5 1.5 0 0 0 .6 1.2l.1.1 9.5-9.5v-.2L3.7 2.2l-.1.1Z" />
      <path fill="#FBBC04" d="m16.4 15.5-3.2-3.2v-.2l3.2-3.2.1.1 3.8 2.1c1.1.6 1.1 1.6 0 2.2l-3.8 2.1-.1.1Z" />
      <path fill="#EA4335" d="m16.5 15.4-3.3-3.3L3.6 21.7c.4.4 1 .4 1.7 0l11.2-6.3Z" />
      <path fill="#4285F4" d="M16.5 8.6 5.3 2.3c-.7-.4-1.3-.3-1.7 0l9.6 9.6 3.3-3.3Z" />
    </svg>
  );
}

function AppleBadgeIcon() {
  return (
    <svg width="23" height="23" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M16.365 12.71c-.022-2.183 1.785-3.237 1.867-3.287-1.018-1.488-2.602-1.692-3.164-1.714-1.344-.137-2.628.795-3.31.795-.682 0-1.737-.776-2.857-.754-1.469.022-2.825.855-3.581 2.17-1.53 2.655-.391 6.584 1.098 8.738.728 1.053 1.594 2.235 2.732 2.192 1.098-.044 1.512-.709 2.838-.709 1.326 0 1.698.709 2.857.687 1.18-.022 1.927-1.074 2.648-2.129.835-1.221 1.179-2.404 1.2-2.465-.026-.012-2.306-.885-2.328-3.524ZM14.19 6.292c.604-.732 1.012-1.751.9-2.765-.871.035-1.926.581-2.55 1.312-.559.647-1.049 1.686-.918 2.681.972.075 1.964-.496 2.568-1.228Z" />
    </svg>
  );
}

export function AppDownloadBanner() {
  return (
    <section className="o24-app-band" aria-label="Download the Osudh24 mobile app">
      <div className="o24-app-pattern" aria-hidden="true" />
      <div className="o24-app-inner">
        {/* Left Phone Mockup — Real App Home Screen (peeking from bottom) */}
        <div className="o24-phone-slot is-left" aria-hidden="true">
          <div className="o24-phone is-peeking-bottom">
            <div className="o24-phone-notch" />
            <div className="o24-phone-status">
              <span>9:41</span>
              <span className="o24-status-icons">
                <span className="o24-sig"><i /><i /><i /><i /></span>
                <span className="o24-batt" />
              </span>
            </div>
            <div className="o24-phone-screen">
              <img
                src="/app-banner/app_home.png"
                alt="Osudh24 mobile app home screen"
                loading="lazy"
                draggable={false}
              />
            </div>
          </div>
        </div>

        {/* Center Copy + Store Badges */}
        <div className="o24-app-center">
          <h2 className="o24-app-title">
            Everyday Care,
            <span>
              Right in Your <em>Pocket</em>
            </span>
          </h2>

          <p className="o24-app-sub">
            Available free on Android &amp; iOS — order genuine medicines, book lab tests, and consult trusted doctors anytime.
          </p>

          <div className="o24-store-badges">
            <a
              href={PLAY_STORE_LINK}
              target="_blank"
              rel="noreferrer"
              className="o24-store-btn"
              aria-label="Get Osudh24 on Google Play (Android)"
            >
              <GooglePlayBadgeIcon />
              <span>
                <small>GET IT ON</small>
                <strong>Google Play</strong>
              </span>
            </a>

            <a
              href={APP_STORE_LINK}
              target="_blank"
              rel="noreferrer"
              className="o24-store-btn"
              aria-label="Download Osudh24 on the App Store (iOS)"
            >
              <AppleBadgeIcon />
              <span>
                <small>Download on the</small>
                <strong>App Store</strong>
              </span>
            </a>
          </div>

          <div className="o24-app-meta" aria-label="App highlights">
            <span>2–4 hr delivery</span>
            <i aria-hidden="true" />
            <span>Easy Rx upload</span>
            <i aria-hidden="true" />
            <span>1,000+ lab tests</span>
          </div>
        </div>

        {/* Right Phone Mockup — Real App All Medicines Screen (hanging from top) */}
        <div className="o24-phone-slot is-right" aria-hidden="true">
          <div className="o24-phone is-hanging-top">
            <div className="o24-phone-screen">
              <img
                src="/app-banner/app_medicines.png"
                alt="Osudh24 mobile app all medicines screen"
                loading="lazy"
                draggable={false}
              />
            </div>
            <div className="o24-phone-homebar" />
          </div>
        </div>
      </div>
    </section>
  );
}
