import './maniatech.css';

import { Inter } from 'next/font/google';

import { PromoBar } from './components/PromoBar';
import { Header } from './components/Header';
import { Hero } from './components/Hero';
import { Benefits } from './components/Benefits';
import { ProductGrid } from './components/ProductGrid';
import { Newsletter } from './components/Newsletter';
import { Footer } from './components/Footer';

const inter = Inter({ subsets: ['latin', 'greek'], display: 'swap' });

export const metadata = {
  title: 'ManiaTech — Τεχνολογία & Gadgets',
  description:
    'Ασύρματα ακουστικά, smartwatch, powerbanks & gadgets σε ασυναγώνιστες τιμές.',
};

export default function ManiaTechPage() {
  return (
    <div className={`mt-root ${inter.className}`}>
      <PromoBar />
      <Header />
      <main>
        <Hero />
        <Benefits />
        <ProductGrid />
        <Newsletter />
      </main>
      <Footer />
    </div>
  );
}
