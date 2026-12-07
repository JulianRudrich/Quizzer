import { expect, type Page, test } from '@playwright/test';
import { type Person, person, uniqueName } from './helpers';

const question = (page: Page) => page.getByRole('dialog', { name: 'Geschichte für 200' });

test('two teams of two play a quiz evening', async ({ browser }) => {
  test.slow();
  const host = await person(browser, 'Hanna');
  const players = [
    await person(browser, 'Anna'),
    await person(browser, 'Ben'),
    await person(browser, 'Clara'),
    await person(browser, 'David'),
  ];
  const [anna, ben, clara, david] = players as [Person, Person, Person, Person];
  const everyone = [host, ...players];

  try {
    // Hanna writes a one-question quiz and opens a lobby.
    const title = uniqueName('Teamabend');
    await host.page.getByLabel('Titel des neuen Quiz').fill(title);
    await host.page.getByRole('button', { name: 'Neues Quiz' }).click();
    await host.page.getByRole('button', { name: 'Geschichte für 200' }).click();
    await host.page.getByLabel('Frage', { exact: true }).fill('Wer malte die Mona Lisa?');
    await host.page.getByLabel('Antwort', { exact: true }).fill('Leonardo da Vinci');
    await expect(host.page.getByRole('status')).toHaveText('Gespeichert');
    await host.page.goto('/');
    await host.page
      .getByRole('listitem')
      .filter({ hasText: title })
      .getByRole('button', { name: 'Lobby öffnen' })
      .click();
    await expect(host.page).toHaveURL(/\/play\/[A-HJ-NP-Z2-9]{6}$/);
    const code = new URL(host.page.url()).pathname.split('/').pop()!;

    // She switches to teams before anyone is there; players join one after another.
    await host.page.getByRole('button', { name: 'Teams', exact: true }).click();
    await expect(host.page.getByRole('listitem', { name: 'Team Rot' })).toBeVisible();
    for (const player of players) {
      await player.page.goto(`/play/${code}`);
      await expect(player.page.getByText('Der Host teilt die Teams ein.')).toBeVisible();
    }
    const red = host.page.getByRole('listitem', { name: 'Team Rot' });
    const blue = host.page.getByRole('listitem', { name: 'Team Blau' });
    // New players fill the smaller team: Anna and Clara are red, Ben and David blue.
    await expect(red.getByText(anna.name)).toBeVisible();
    await expect(red.getByText(clara.name)).toBeVisible();
    await expect(blue.getByText(ben.name)).toBeVisible();
    await expect(blue.getByText(david.name)).toBeVisible();

    // Hanna swaps Clara and David: one by drag and drop, one with the picker.
    await red.getByText(clara.name).dragTo(blue);
    await expect(blue.getByText(clara.name)).toBeVisible();
    await host.page
      .getByRole('combobox', { name: `Team von ${david.name}` })
      .selectOption({ label: 'Team Rot' });
    await expect(red.getByText(david.name)).toBeVisible();

    // Blue calls itself "Raptoren"; everyone sees the new name and their own team.
    const blueName = host.page.getByRole('textbox', { name: 'Name von Team Blau' });
    await blueName.fill('Raptoren');
    await blueName.press('Enter');
    const raptors = host.page.getByRole('listitem', { name: 'Raptoren' });
    await expect(raptors.getByText(ben.name)).toBeVisible();
    await expect(
      ben.page.getByRole('listitem', { name: 'Raptoren' }).getByText('Dein Team'),
    ).toBeVisible();
    await expect(
      anna.page.getByRole('listitem', { name: 'Team Rot' }).getByText('Dein Team'),
    ).toBeVisible();

    await host.page.getByRole('button', { name: 'Spiel starten' }).click();
    for (const { page } of everyone) {
      await expect(page.getByRole('region', { name: 'Spielbrett' })).toBeVisible();
      await expect(page.getByRole('article', { name: /^Team Rot: 0/ })).toBeVisible();
      await expect(page.getByRole('article', { name: /^Raptoren: 0/ })).toBeVisible();
    }

    // The team whose turn it is answers wrong; any player of the other team may buzz.
    await host.page.getByRole('button', { name: 'Geschichte für 200' }).click();
    const status = question(host.page).getByRole('status');
    await expect(status).toHaveText(/ ist dran$/);
    const redFirst = (await status.textContent())?.startsWith('Team Rot') ?? false;
    const [first, second] = redFirst
      ? (['Team Rot', 'Raptoren'] as const)
      : (['Raptoren', 'Team Rot'] as const);
    const buzzer = redFirst ? clara : anna;
    const teammate = redFirst ? ben : david;
    const opponent = redFirst ? anna : ben;
    await host.page.getByRole('button', { name: 'Falsch', exact: true }).click();
    await expect(question(buzzer.page).getByRole('status')).toHaveText(
      'Buzzer frei – wer übernimmt die Frage?',
    );
    await expect(question(opponent.page).getByRole('button', { name: 'BUZZER' })).toHaveCount(0);
    await expect(question(teammate.page).getByRole('button', { name: 'BUZZER' })).toBeEnabled();
    await buzzer.page.getByRole('button', { name: 'BUZZER' }).click();
    for (const { page } of everyone) {
      await expect(question(page).getByRole('status')).toHaveText(
        `${buzzer.name} hat für ${second} gebuzzert`,
      );
    }
    await host.page.getByRole('button', { name: 'Antwort zeigen' }).click();
    await host.page.getByRole('button', { name: 'Richtig', exact: true }).click();

    // The team that answered wrong loses half the points, the buzzing team wins half.
    for (const { page } of everyone) {
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(
        page.getByRole('article', { name: new RegExp(`^${first}: −100`) }),
      ).toBeVisible();
      await expect(
        page.getByRole('article', { name: new RegExp(`^${second}: 100`) }),
      ).toBeVisible();
    }

    // The whole team wins.
    await host.page.getByRole('button', { name: 'Siegerehrung' }).click();
    const members = redFirst ? [ben.name, clara.name] : [anna.name, david.name];
    for (const { page } of everyone) {
      const finale = page.getByRole('dialog', { name: 'Gewonnen hat' });
      await expect(finale).toContainText(second);
      for (const name of members) await expect(finale).toContainText(name);
    }
    await host.page.getByRole('button', { name: 'Spiel beenden und werten' }).click();
    await host.page.getByRole('button', { name: 'Wirklich?' }).click();
    for (const { page } of everyone) {
      await expect(page.getByRole('link', { name: 'Zur Übersicht' })).toBeVisible();
    }
  } finally {
    for (const { context } of everyone) await context.close();
  }
});
