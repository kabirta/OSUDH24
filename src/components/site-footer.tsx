import {Mail, MapPin, Phone} from 'lucide-react';
import './site-footer.css';

const SUPPORT_PHONE_RAW = '+919242427072';
const SUPPORT_PHONE_DISPLAY = '+91 92424 27072';
const SUPPORT_EMAIL = 'care@osudh24.in';

export interface SiteFooterProps {
  onHome: () => void;
  onBrowse: (category: string) => void;
  onDoctors: () => void;
  onLabTests: () => void;
  onAbout: () => void;
  onPrescription: () => void;
  onAccount: () => void;
  onCart: () => void;
  onOffers: () => void;
  onHelp: () => void;
  onPrivacy: () => void;
  onLocation: () => void;
  onBrands: () => void;
}

export function SiteFooter(props: SiteFooterProps) {
  const year = new Date().getFullYear();

  return (
    <footer className="o24-footer" aria-label="Site footer">
      <div className="o24-footer-inner">
        <div className="o24-footer-grid">
          {/* Column 1: Brand Only */}
          <div className="o24-footer-brand">
            <a
              href="#top"
              className="o24-footer-logo-link"
              aria-label="Osudh24 home"
              onClick={e => { e.preventDefault(); props.onHome(); }}
            >
              <img
                src="/osudh24-logo.png"
                alt="Osudh24 Pharmacy & Wellness"
                width="162"
                height="54"
              />
            </a>
            <p className="o24-footer-tagline">
              Genuine medicines, diagnostic lab tests, and doctor consultations — closer to you across West Bengal.
            </p>
          </div>

          {/* Column 2: Services */}
          <div className="o24-footer-col">
            <h4>Services</h4>
            <ul>
              <li><button type="button" onClick={() => props.onBrowse('Medicines')}>Medicines</button></li>
              <li><button type="button" onClick={props.onDoctors}>Doctors</button></li>
              <li><button type="button" onClick={props.onLabTests}>Lab Tests</button></li>
              <li><button type="button" onClick={props.onPrescription}>Upload Prescription</button></li>
              <li><button type="button" onClick={props.onAbout}>About Osudh24</button></li>
            </ul>
          </div>

          {/* Column 3: Categories */}
          <div className="o24-footer-col">
            <h4>Categories</h4>
            <ul>
              <li><button type="button" onClick={() => props.onBrowse('All')}>All Products</button></li>
              <li><button type="button" onClick={() => props.onBrowse('Health & wellness')}>Health &amp; Wellness</button></li>
              <li><button type="button" onClick={() => props.onBrowse('Vitamins & supplements')}>Vitamins &amp; Supplements</button></li>
              <li><button type="button" onClick={() => props.onBrowse('Diabetes care')}>Diabetes Care</button></li>
              <li><button type="button" onClick={() => props.onBrowse('Skin & personal care')}>Skin &amp; Personal Care</button></li>
              <li><button type="button" onClick={() => props.onBrowse('Mother & baby')}>Mother &amp; Baby</button></li>
              <li><button type="button" onClick={() => props.onBrowse('Health devices')}>Health Devices</button></li>
              <li><button type="button" onClick={props.onBrands}>Brands</button></li>
            </ul>
          </div>

          {/* Column 4: Account & Help */}
          <div className="o24-footer-col">
            <h4>Account</h4>
            <ul>
              <li><button type="button" onClick={props.onAccount}>Login / Signup</button></li>
              <li><button type="button" onClick={props.onCart}>My Cart</button></li>
              <li><button type="button" onClick={props.onOffers}>Offers (WELCOME10)</button></li>
              <li><button type="button" onClick={props.onLocation}>Check Delivery PIN</button></li>
              <li><button type="button" onClick={props.onHelp}>Help &amp; Support</button></li>
              <li><button type="button" onClick={props.onPrivacy}>Privacy &amp; Terms</button></li>
            </ul>
          </div>

          {/* Column 5: Contact (Call, Email Support, Service Area) */}
          <div className="o24-footer-col">
            <h4>Contact</h4>
            <ul className="o24-footer-contacts">
              <li>
                <a href={`tel:${SUPPORT_PHONE_RAW}`}>
                  <span className="o24-fc-ico"><Phone size={15} /></span>
                  <span>
                    <small>Call</small>
                    <strong>{SUPPORT_PHONE_DISPLAY}</strong>
                  </span>
                </a>
              </li>
              <li>
                <a href={`mailto:${SUPPORT_EMAIL}`}>
                  <span className="o24-fc-ico"><Mail size={15} /></span>
                  <span>
                    <small>Email Support</small>
                    <strong>{SUPPORT_EMAIL}</strong>
                  </span>
                </a>
              </li>
              <li>
                <div className="o24-fc-static">
                  <span className="o24-fc-ico"><MapPin size={15} /></span>
                  <span>
                    <small>Service Area</small>
                    <strong>West Bengal, India</strong>
                  </span>
                </div>
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Bottom Legal Bar */}
      <div className="o24-footer-bottom">
        <div className="o24-footer-bottom-inner">
          <span>© {year} Osudh24 · Osudh24.in. All rights reserved.</span>
          <button type="button" onClick={props.onPrivacy}>Privacy &amp; Terms</button>
        </div>
      </div>
    </footer>
  );
}
