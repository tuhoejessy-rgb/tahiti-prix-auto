const { chromium } = require('playwright');
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  'https://rnugqputexrslrslitab.supabase.co',
  'sb_publishable_aq_vkhZbwdWZxMXSapuRlA_ZGK81nGU'
);

(async () => {

  const browser = await chromium.launch({
    headless: false
  });

  const page = await browser.newPage();

  console.log('Bot démarré...');

  while (true) {

    const { data: demandes, error } = await supabase
      .from('demandes-web')
      .select('*')
      .eq('statut', 'attente');

    if (error) {
      console.log(error.message);
      await new Promise(r => setTimeout(r, 5000));
      continue;
    }

    for (const demande of demandes) {

      const produit = demande.produit;

      console.log('Recherche :', produit);

      const url =
        'https://ecourses.carrefour.pf/arue/recherche?controller=search&s=' +
        encodeURIComponent(produit);

      await page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: 60000
      });

      await page.waitForTimeout(8000);

      const texte = await page.locator('body').innerText();

      const lignes = texte
        .split('\n')
        .map(ligne => ligne.trim())
        .filter(Boolean);

      const indexPrix = lignes.findIndex(ligne =>
        /^\d+\s*XPF$/i.test(ligne)
      );

      let prix = 'Non trouvé';

      if (indexPrix !== -1) {
        prix = lignes[indexPrix];
      }

      console.log(prix);

      await supabase
        .from('prix-web')
        .insert([
          {
            nom: produit,
            prix: prix,
            magasin: 'Carrefour Arue',
            demande_id: demande.id
          }
        ]);

      await supabase
        .from('demandes-web')
        .update({
          statut: 'termine'
        })
        .eq('id', demande.id);

      console.log('Terminé');
    }

    await new Promise(r => setTimeout(r, 5000));
  }

})();