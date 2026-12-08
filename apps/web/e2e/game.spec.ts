import { expect, type Page, test } from '@playwright/test';
import { type Person, person, uniqueName } from './helpers';

const question = (page: Page) => page.getByRole('dialog', { name: 'Geschichte für 200' });

test('a host and two players play a quiz evening', async ({ browser }) => {
  test.slow();
  const host = await person(browser, 'Hanna');
  const anna = await person(browser, 'Anna');
  const ben = await person(browser, 'Ben');
  const everyone = [host, anna, ben];
  const players = [anna, ben];

  try {
    // Hanna writes a very short quiz: one question is enough to play.
    const title = uniqueName('Abend');
    await host.page.getByLabel('Titel des neuen Quiz').fill(title);
    await host.page.getByRole('button', { name: 'Neues Quiz' }).click();
    await expect(host.page.getByRole('textbox', { name: 'Titel des Quiz' })).toHaveValue(title);
    await host.page.getByRole('button', { name: 'Geschichte für 200' }).click();
    await host.page.getByLabel('Frage', { exact: true }).fill('Wer erfand den Buchdruck?');
    await host.page.getByLabel('Antwort', { exact: true }).fill('Gutenberg');
    await expect(host.page.getByRole('status')).toHaveText('Gespeichert');

    // On her dashboard the quiz is ready to play; she opens a lobby.
    await host.page.goto('/');
    const item = host.page.getByRole('listitem').filter({ hasText: title });
    await expect(item.getByText('Spielbereit')).toBeVisible();
    await item.getByRole('button', { name: 'Lobby öffnen' }).click();
    await expect(host.page).toHaveURL(/\/play\/[A-HJ-NP-Z2-9]{6}$/);
    const code = new URL(host.page.url()).pathname.split('/').pop()!;
    await expect(host.page.getByText('Noch keine Spieler beigetreten.')).toBeVisible();

    // Anna types the code (in lower case); Ben picks the game from the open games.
    await anna.page.getByLabel('Beitrittscode').fill(code.toLowerCase());
    await anna.page.getByRole('button', { name: 'Beitreten' }).click();
    await expect(anna.page).toHaveURL(new RegExp(`/play/${code}$`));
    await ben.page.reload();
    await ben.page
      .getByRole('list', { name: 'Offene Spiele' })
      .getByRole('link', { name: new RegExp(title) })
      .click();
    for (const player of players) {
      await expect(
        player.page.getByText('Gleich geht’s los – der Host startet das Spiel.'),
      ).toBeVisible();
    }
    const lobby = host.page.getByRole('region', { name: /^Spieler \(2 von 6\)$/ });
    await expect(lobby.getByText(anna.name)).toBeVisible();
    await expect(lobby.getByText(ben.name)).toBeVisible();
    await host.page.getByRole('button', { name: 'Spiel starten' }).click();

    // Hanna opens the question; only she sees the answer.
    for (const { page } of everyone) {
      await expect(page.getByRole('region', { name: 'Spielbrett' })).toBeVisible();
    }
    await host.page.getByRole('button', { name: 'Geschichte für 200' }).click();
    for (const { page } of everyone) {
      await expect(question(page)).toContainText('Wer erfand den Buchdruck?');
    }
    await expect(question(host.page)).toContainText('Gutenberg');
    for (const { page } of players) await expect(question(page)).not.toContainText('Gutenberg');

    // Whoever's turn it is answers wrong, and the other one buzzes.
    const status = question(host.page).getByRole('status');
    await expect(status).toHaveText(/ ist dran$/);
    const first: Person = (await status.textContent())?.startsWith(anna.name) ? anna : ben;
    const other: Person = first === anna ? ben : anna;
    await host.page.getByRole('button', { name: 'Falsch', exact: true }).click();
    await expect(question(other.page).getByRole('status')).toHaveText(
      'Buzzer frei – wer übernimmt die Frage?',
    );
    await expect(question(first.page).getByRole('button', { name: 'BUZZER' })).toHaveCount(0);
    await other.page.getByRole('button', { name: 'BUZZER' }).click();
    const buzzed = `${other.name} hat die Frage per Buzzer übernommen`;
    for (const { page } of everyone) {
      await expect(question(page).getByRole('status')).toHaveText(buzzed);
    }

    // Hanna takes the buzz back: the buzzer is free again, and the other one buzzes again.
    await question(host.page)
      .getByRole('button', { name: `Rückgängig: Buzzer von ${other.name}` })
      .click();
    await expect(question(other.page).getByRole('status')).toHaveText(
      'Buzzer frei – wer übernimmt die Frage?',
    );
    await other.page.keyboard.press('Space');
    await expect(question(host.page).getByRole('status')).toHaveText(buzzed);

    // The answer for everyone, then it counts as right.
    await host.page.getByRole('button', { name: 'Antwort zeigen' }).click();
    for (const { page } of players) {
      await expect(question(page).getByLabel('Antwort')).toHaveText('Gutenberg');
    }
    await host.page.getByRole('button', { name: 'Richtig', exact: true }).click();
    for (const { page } of everyone) {
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(
        page.getByRole('article', { name: new RegExp(`^${first.name}: −100`) }),
      ).toBeVisible();
      await expect(
        page.getByRole('article', { name: new RegExp(`^${other.name}: 100`) }),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Geschichte für 200, gespielt' }),
      ).toBeVisible();
    }

    // A reload in between costs nothing.
    await first.page.reload();
    await expect(
      first.page.getByRole('article', { name: new RegExp(`^${first.name}: −100`) }),
    ).toBeVisible();

    // The award ceremony on every screen, then Hanna ends and records the game.
    await host.page.getByRole('button', { name: 'Siegerehrung' }).click();
    for (const { page } of everyone) {
      await expect(page.getByRole('dialog', { name: 'Gewonnen hat' })).toContainText(other.name);
    }
    await host.page.getByRole('button', { name: 'Spiel beenden und werten' }).click();
    await host.page.getByRole('button', { name: 'Wirklich?' }).click();
    for (const { page } of everyone) {
      await expect(page.getByText('Gewonnen hat')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Zur Übersicht' })).toBeVisible();
    }

    // The game is over: it is no longer among the open games.
    await anna.page.getByRole('link', { name: 'Zur Übersicht' }).click();
    await expect(anna.page.getByRole('heading', { name: 'Offene Spiele' })).toBeVisible();
    // (It is among the last evenings now.)
    await expect(
      anna.page
        .getByRole('list', { name: 'Offene Spiele' })
        .getByRole('link', { name: new RegExp(title) }),
    ).toHaveCount(0);

    // Ben reads the report of the evening straight from the result.
    await ben.page.getByRole('link', { name: 'Zum Spielbericht' }).click();
    await expect(ben.page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    const standings = ben.page.getByRole('region', { name: 'Endstand' });
    await expect(standings.getByText('Gewonnen hat')).toBeVisible();
    await expect(standings.getByRole('listitem').first()).toContainText(other.name);
    const played = ben.page.getByRole('listitem').filter({ hasText: 'Wer erfand den Buchdruck?' });
    await expect(played).toContainText('Gutenberg');
    await expect(played.getByRole('list', { name: 'Antworten' }).getByRole('listitem')).toHaveText([
      `✗${first.name}falsch−100`,
      `✓${other.name}richtigBuzzer+100`,
    ]);

    // Anna finds the winner on the leaderboard: one win from one evening.
    await anna.page.getByRole('link', { name: 'Ganzes Leaderboard →' }).click();
    const winner = anna.page
      .getByRole('row')
      .filter({ has: anna.page.getByRole('rowheader', { name: other.name }) });
    await expect(winner.getByRole('cell')).toHaveText([/^\d+$/, '1', '1', '100', '100']);
    const loser = anna.page
      .getByRole('row')
      .filter({ has: anna.page.getByRole('rowheader', { name: first.name }) });
    await expect(loser.getByRole('cell')).toHaveText([/^\d+$/, '0', '1', '−100', '−100']);

    // And the evening among the past ones, with its report.
    await anna.page.goto('/history');
    await anna.page.getByRole('link', { name: new RegExp(`^${title}, `) }).click();
    await expect(anna.page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(anna.page.getByText('Gutenberg')).toBeVisible();
  } finally {
    for (const { context } of everyone) await context.close();
  }
});
