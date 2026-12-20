export const LINES = [
  {
    id: 'A',
    name: 'Bruxelles',
    short: 'BRU',
    color: '#D94136',
    dark: '#99261E',
    light: '#FDE8E6',
    shape: 'circle',
  },
  {
    id: 'B',
    name: 'Paris',
    short: 'PAR',
    color: '#2563EB',
    dark: '#1D4ED8',
    light: '#E0ECFF',
    shape: 'square',
  },
  {
    id: 'C',
    name: 'Liège',
    short: 'LGE',
    color: '#15803D',
    dark: '#14532D',
    light: '#DCFCE7',
    shape: 'diamond',
  },
  {
    id: 'D',
    name: 'Anvers',
    short: 'ANV',
    color: '#D97706',
    dark: '#92400E',
    light: '#FEF3C7',
    shape: 'triangle',
  },
];

export const LINE_BY_ID = Object.fromEntries(LINES.map((l) => [l.id, l]));

export const UPGRADES = [
  {
    id: 'platform4',
    title: 'Quai 4',
    desc: 'Ouvre une 4e voie pour absorber les heures de pointe.',
    baseCost: 180,
    maxLevel: 1,
    icon: `<svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect x="3" y="6" width="26" height="12" rx="3" fill="#22262E"/>
      <path d="M6 10h20M6 14h20" stroke="#94A3B8" stroke-width="1.6" stroke-linecap="round"/>
      <rect x="3" y="18" width="26" height="2.5" fill="#EAB308"/>
      <rect x="3" y="20.5" width="26" height="6.5" rx="2" fill="#DFD8CB"/>
      <rect x="6" y="21.5" width="11" height="4.5" rx="1.5" fill="#1E232B"/>
      <text x="11.5" y="25" text-anchor="middle" font-size="4.4" font-weight="800" fill="#E7BA61" font-family="monospace">Q4</text>
      <path d="M23 21.8v4M21 23.8h4" stroke="#15803D" stroke-width="1.8" stroke-linecap="round"/>
    </svg>`,
  },
  {
    id: 'dedicatedTracks',
    title: 'Aiguillage Fixe',
    desc: 'Verrouille un quai sur une ligne précise (+1 quai verrouillable par niveau). Tapez Q1–Q4 ou choisissez ci-dessous.',
    baseCost: 120,
    costStep: 90,
    maxLevel: 4,
    icon: `<svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect x="11" y="3" width="10" height="22" rx="5" fill="#17191E" stroke="#C8922E" stroke-width="1.6"/>
      <circle cx="16" cy="9.5" r="3" fill="#D94136"/>
      <circle cx="16" cy="18.5" r="2.6" fill="#F8FAFC"/>
      <path d="M16 25v4M11 29h10" stroke="#475569" stroke-width="2" stroke-linecap="round"/>
    </svg>`,
  },
  {
    id: 'autoTicket',
    title: 'Borne Express',
    desc: 'Valide automatiquement les billets (?) toutes les quelques secondes.',
    baseCost: 110,
    costStep: 90,
    maxLevel: 3,
    icon: `<svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect x="7" y="4" width="18" height="24" rx="4" fill="#1E293B" stroke="#38BDF8" stroke-width="1.6"/>
      <rect x="10" y="9" width="12" height="10" rx="2" fill="#0284C7"/>
      <path d="M11 14h10" stroke="#BAE6FD" stroke-width="1.8" stroke-linecap="round"/>
      <circle cx="16" cy="6.5" r="1.4" fill="#34D399"/>
      <rect x="11.5" y="22.5" width="9" height="2" rx="1" fill="#94A3B8"/>
    </svg>`,
  },
  {
    id: 'capacity',
    title: 'Rames Longues',
    desc: '+2 places par train, +15 % recettes, arrêt à quai prolongé et affluence accrue.',
    baseCost: 140,
    costStep: 120,
    maxLevel: 3,
    icon: `<svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M11 10l4-4 4 4M12 6h6" stroke="#C8922E" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
      <rect x="3" y="10" width="26" height="13" rx="5" fill="#F4F1EA" stroke="#1E232B" stroke-width="1.4"/>
      <path d="M4 18.5h24v1.5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-1.5z" fill="#2563EB"/>
      <rect x="14.5" y="10.5" width="3" height="12" fill="#2B313C"/>
      <rect x="6.5" y="12.5" width="6" height="4.2" rx="1" fill="#FBBF24"/>
      <rect x="19.5" y="12.5" width="5.5" height="4.2" rx="1" fill="#FBBF24"/>
      <path d="M4 26h24" stroke="#64748B" stroke-width="2" stroke-linecap="round"/>
    </svg>`,
  },
  {
    id: 'cafe',
    title: 'Café du Hall',
    desc: 'Les voyageurs patientent 25 % plus longtemps avant de s’impatienter.',
    baseCost: 100,
    costStep: 85,
    maxLevel: 3,
    icon: `<svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M11 9c0-2 1.5-2.5 1.5-4M16 9c0-2 1.5-2.5 1.5-4" stroke="#B45309" stroke-width="1.6" stroke-linecap="round"/>
      <path d="M7 12h13v8a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6v-8z" fill="#4A2511"/>
      <path d="M20 14h2.5a3 3 0 0 1 0 6H20" stroke="#4A2511" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M6 12h15" stroke="#C84B31" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M6 27.5h17" stroke="#B45309" stroke-width="2" stroke-linecap="round"/>
    </svg>`,
  },
  {
    id: 'announcements',
    title: 'Haut-parleurs',
    desc: 'Les voyageurs rejoignent leur quai 35 % plus vite.',
    baseCost: 90,
    costStep: 75,
    maxLevel: 3,
    icon: `<svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect x="4" y="12" width="6" height="8" rx="2" fill="#23272F"/>
      <path d="M10 12.5L19 7v18l-9-5.5v-7z" fill="#C8922E" stroke="#1E232B" stroke-width="1.3" stroke-linejoin="round"/>
      <path d="M22.5 12a5.5 5.5 0 0 1 0 8M25.5 9a9.5 9.5 0 0 1 0 14" stroke="#D97706" stroke-width="1.8" stroke-linecap="round"/>
    </svg>`,
  },
];

export const GAME_CONFIG = {
  maxLives: 5,
  maxWaitingPassengers: 22,
  baseTrainCapacity: 5,
  baseTrainDwellSeconds: 18,
  basePassengerPatience: 32,
  vipPatienceFactor: 0.74,
  baseTicketValue: 15,
  vipMultiplier: 3,
  fullTrainBonus: 45,
  ticketValidationReward: 10,
  incidentRepairTaps: 3,
  storageKeyBest: 'quai_central_best_v1',
};
