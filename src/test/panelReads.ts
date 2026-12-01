import type { PanelLine, PanelRead } from '../scanner/panel';

const g = (text: string): PanelLine => ({ text, color: 'green' });
const r = (text: string): PanelLine => ({ text, color: 'red' });
const b = (text: string): PanelLine => ({ text, color: 'blue' });
const n = (text: string): PanelLine => ({ text, color: 'neutral' });

/** Item-panel reads, as OCR returned them from real screenshots, shared by the website and companion tests. */
export const PANEL_READS: Array<{ name: string; read: PanelRead }> = [
  { name: 'gear with mutations and a Premium effect', read: { stars: 3, infoLines: ['[Diamond] [Silver] Steampunk', 'Goggle', 'Epic', '$451,200', 'Condition: 85%'],
    statLines: [g('+136% Luck'), g('+64% Bid Zone Width'), r('-2% Tip Chance'), b('Mutated Luck'), n('Each worn accessory adds luck based'), n('on its mutator')] } },
  { name: 'green negative Bid Arrow', read: { stars: 2, infoLines: ['Reactor Fedora', 'Mythical', '$53,136', 'Condition: 55%'], statLines: [g('-45% Bid Arrow Speed'), g('+75% Luck'), b('Mutated Luck')] } },
  { name: 'red positive Bid Arrow', read: { stars: 1, infoLines: ['[Diamond] Steampunk Valk Helm', 'Epic', 'Condition: 97%'], statLines: [g('+13% Bid Recovery'), g('+7.5% NPC Offers Bonus'), r('+3% Bid Arrow Speed')] } },
  { name: 'sign misread, colour decides', read: { stars: 1, infoLines: ['[Limited] Franken Bunny Wristband', 'Legendary'], statLines: [r('6% Energy Drink Time'), r('3% Bid Arrow Speed')] } },
  { name: 'blue numeric authentication', read: { stars: 2, infoLines: ['[Police] Police Vest', 'Legendary', '$63,763.20', 'Condition: 96%'], statLines: [g('+65% Luck'), g('+9.7% NPC Offers Bonus'), b('+18% Bid Zone Width')] } },
  { name: 'spaced decimal in authentication', read: { stars: 3, infoLines: ['[Cobwebbed] Race Valk', 'Mythical'], statLines: [g('-76% Bid Arrow Speed'), b('+7. 7% NPC Offers/Bonus')] } },
  { name: 'unknown item name', read: { stars: 1, infoLines: ['Mystery Thing', 'Rare'], statLines: [g('+5% Luck')] } },
  { name: 'Gavel on one line', read: { stars: 2, infoLines: ['[Void +74%] Gavel Trophy', 'Legendary', '$2,286.90', 'Condition: 92%'], statLines: [] } },
  { name: 'Gavel wrapped over two lines', read: { stars: 0, infoLines: ['[Chrome +133%] [Diamond +129%]', 'Gavel Trophy', 'Legendary', 'Condition: 97%'], statLines: [] } },
  { name: 'Wooden certificate', read: { stars: 2, infoLines: ['Wooden Certificate Of Authenticity', 'Epic', '$2,160', 'Condition: 50%'], statLines: [] } },
  { name: 'Limited certificate, wrapped', read: { stars: 2, infoLines: ['[Limited] Limited Certificate Of', 'Authenticity', 'Limited'], statLines: [] } },
  { name: 'empty read', read: { stars: 0, infoLines: [], statLines: [] } },
  { name: 'garbled name', read: { stars: 1, infoLines: ['<7 NS) UNSOSIANI/N\\ANADU YD', 'Condition: 63%'], statLines: [g('+34% Luck')] } },
  { name: 'known item, rarity typo', read: { stars: 1, infoLines: ['Cow Dominus', 'Mythica1', 'Condition: 54%'], statLines: [g('+58% Luck'), g('-35% Bid Arrow Speed')] } }
];
