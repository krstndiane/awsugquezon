import { labels } from '@cloud-quezon/content';

/** From the build settings; the Contact page and the footer both show these. */
export const contactEmail: string = import.meta.env.PUBLIC_CONTACT_EMAIL || labels.tba;
export const socialLinks = String(import.meta.env.PUBLIC_SOCIAL_LINKS || '')
  .split(/[,\s]+/)
  .filter((s) => URL.canParse(s) && s.startsWith('https://'));

const icons = [
  {
    name: 'Facebook',
    host: 'facebook.com',
    path: 'M14 8.5V6.8c0-.8.5-1.3 1.4-1.3H17V2.4h-2.6C11.6 2.4 10.4 4 10.4 6.3v2.2H8v3.2h2.4v9.9H14v-9.9h2.6l.5-3.2z',
  },
  {
    name: 'LinkedIn',
    host: 'linkedin.com',
    path: 'M3 8.8h3.8V21H3zM4.9 3a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4M9.3 8.8h3.6v1.7c.6-1.1 1.9-2 3.7-2 3.6 0 4.4 2.3 4.4 5.4V21h-3.8v-6.3c0-1.6-.3-2.9-1.9-2.9s-2.2 1.2-2.2 2.8V21H9.3z',
  },
  {
    name: 'Instagram',
    host: 'instagram.com',
    path: 'M7.5 2h9A5.5 5.5 0 0 1 22 7.5v9a5.5 5.5 0 0 1-5.5 5.5h-9A5.5 5.5 0 0 1 2 16.5v-9A5.5 5.5 0 0 1 7.5 2m0 2.2a3.3 3.3 0 0 0-3.3 3.3v9a3.3 3.3 0 0 0 3.3 3.3h9a3.3 3.3 0 0 0 3.3-3.3v-9a3.3 3.3 0 0 0-3.3-3.3zM12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10m0 2.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6M17.3 5.5a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4',
  },
  {
    name: 'TikTok',
    host: 'tiktok.com',
    path: 'M12.6 2h3.3c.3 2.4 1.7 4 4.1 4.2v3.3c-1.5 0-2.9-.4-4.1-1.3v6.7c0 4.2-3 7-6.6 7A6.5 6.5 0 0 1 3 15.4c0-4 3.300-6.800 7.200-6.500v3.500c-2-.3-3.700 1-3.700 3 0 1.800 1.300 3 3 3 1.900 0 3.100-1.200 3.100-3.500z',
  },
];

/** An icon is a link only when the settings hold an address on that site. */
export const social = icons.map(({ name, host, path }) => ({
  name,
  path,
  url: socialLinks.find((link) => ('.' + new URL(link).hostname).endsWith('.' + host)),
}));
