/** All user-facing German strings live here so wording stays consistent. */
export const de = {
  login: {
    title: 'Anmelden',
    lead: 'Melde dich mit deinem Discord-Konto an. Zugang haben nur Mitglieder eures Discord-Servers.',
    discord: 'Mit Discord anmelden',
    discordMissing: 'Der Discord-Login ist auf diesem Server nicht eingerichtet.',
    devTitle: 'Entwicklungs-Login',
    devName: 'Name',
    devSubmit: 'Als Testnutzer anmelden',
    errors: {
      denied: 'Anmeldung abgebrochen. Ohne Zustimmung bei Discord geht es leider nicht.',
      failed: 'Die Anmeldung hat nicht geklappt. Bitte versuch es noch einmal.',
    },
  },
  noAccess: {
    title: 'Kein Zugang',
    text: 'Dein Discord-Konto ist kein Mitglied des Discord-Servers, für den diese App eingerichtet ist.',
    hint: 'Falls du mehrere Konten hast: Wechsle in Discord auf das richtige Konto und melde dich erneut an.',
    retry: 'Erneut anmelden',
  },
  header: {
    logout: 'Abmelden',
  },
  dashboard: {
    greeting: (name: string) => `Hallo, ${name}!`,
    lead: 'Hier entstehen bald deine Quizze und eure Spieleabende.',
    myQuizzes: 'Meine Quizze',
    myQuizzesSoon: 'Der Quiz-Editor kommt als Nächstes.',
    join: 'Spiel beitreten',
    joinSoon: 'Mit einem Code einem laufenden Spiel beitreten, sobald es Live-Spiele gibt.',
    history: 'Letzte Abende',
    historySoon: 'Leaderboard und Historie folgen nach den ersten Spielen.',
  },
  status: {
    checking: 'Verbinde mit dem Server …',
    online: 'Server verbunden',
    offline: 'Server nicht erreichbar',
  },
  notFound: {
    title: 'Seite nicht gefunden',
    text: 'Diese Seite gibt es nicht (mehr).',
    back: 'Zur Startseite',
  },
  error: {
    title: 'Da ist etwas schiefgelaufen',
    reload: 'Neu laden',
  },
} as const;
