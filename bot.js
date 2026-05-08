const { chromium } = require('playwright');
const { createClient } = require('@supabase/supabase-js');

// ======================
// SUPABASE
// ======================

const supabaseUrl = 'https://rnugqputexrslrslitab.supabase.co';
const supabaseKey = 'sb_publishable_aq_vkhZbwdWZxMXSapuRlA_ZGK81nGU';

const supabase = createClient(supabaseUrl, supabaseKey);

// ======================
// OUTILS TEXTE
// ======================

function nettoyerTexte(texte) {
  return texte
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function scoreProduit(recherche, texteProduit) {
  const rechercheClean = nettoyerTexte(recherche);
  const produitClean = nettoyerTexte(texteProduit);

  let score = 0;

  const mots = rechercheClean
    .split(' ')
    .filter(mot => mot.length >= 3);

  for (const mot of mots) {
    if (produitClean.includes(mot)) {
      score += 10;
    }
  }

  // Bonus si le produit demandé parle d'une bouteille
  if (rechercheClean.includes('bouteille') && produitClean.includes('bouteille')) {
    score += 50;
  }

  // Malus si l'app demande une bouteille mais que Carrefour affiche un pack
  if (rechercheClean.includes('bouteille') && produitClean.includes('pack')) {
    score -= 80;
  }

  // Bonus formats fréquents
  if (rechercheClean.includes('1 5l') && produitClean.includes('1 5l')) {
    score += 40;
  }

  if (rechercheClean.includes('6x') && produitClean.includes('6x')) {
    score += 40;
  }

  return score;
}

function choisirMeilleurProduit(recherche, produits) {
  let meilleurProduit = produits[0];
  let meilleurScore = -9999;

  for (const produit of produits) {
    const score = scoreProduit(recherche, produit.texte);

    if (score > meilleurScore) {
      meilleurScore = score;
      meilleurProduit = produit;
    }
  }

  console.log('Score meilleur produit :', meilleurScore);

  return meilleurProduit;
}

// ======================
// EXTRACTION PRIX
// ======================

function extrairePrixProduit(texteProduit) {
  const lignes = texteProduit
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);

  const indexPrix = lignes.findIndex(
    l => l.toLowerCase() === 'prix'
  );

  if (indexPrix !== -1) {
    for (let i = indexPrix + 1; i < lignes.length; i++) {
      if (/kilo|kg|\/kg|litre/i.test(lignes[i])) {
        continue;
      }

      const match = lignes[i].match(/^(\d[\d\s]*)\s*XPF$/i);

      if (match) {
        return match[1].replace(/\s/g, '') + ' XPF';
      }
    }
  }

  const lignesSansPrixUnitaire = lignes.filter(
    l => !/kilo|kg|\/kg|litre/i.test(l)
  );

  for (const ligne of lignesSansPrixUnitaire) {
    const match = ligne.match(/^(\d[\d\s]*)\s*XPF$/i);

    if (match) {
      return match[1].replace(/\s/g, '') + ' XPF';
    }
  }

  return 'Non trouvé';
}

// ======================
// BOT PRINCIPAL
// ======================

(async () => {
  const browser = await chromium.launch({
    headless: false
  });

  const page = await browser.newPage();

  console.log('================================');
  console.log('BOT CARREFOUR DEMARRE');
  console.log('================================');

  while (true) {
    try {
      const { data: demandes, error } = await supabase
        .from('demandes-web')
        .select('*')
        .eq('statut', 'attente');

      if (error) {
        console.log('Erreur lecture demandes :', error.message);
        await page.waitForTimeout(5000);
        continue;
      }

      if (!demandes || demandes.length === 0) {
        await page.waitForTimeout(3000);
        continue;
      }

      for (const demande of demandes) {
        const produit = demande.produit;

        console.log('\n==============================');
        console.log('RECHERCHE PRODUIT');
        console.log('==============================');
        console.log(produit);

        try {
          const searchUrl =
            'https://ecourses.carrefour.pf/arue/recherche?controller=search&s=' +
            encodeURIComponent(produit);

          console.log('URL :', searchUrl);

          await page.goto(searchUrl, {
            waitUntil: 'networkidle',
            timeout: 60000
          });

          await page.waitForTimeout(3000);

          const produits = await page.$$eval(
            '.product-miniature',
            cards => {
              return cards.map((card, index) => {
                return {
                  index,
                  texte: card.innerText
                };
              });
            }
          );

          if (!produits || produits.length === 0) {
            console.log('Aucun produit trouvé');

            await supabase
              .from('demandes-web')
              .update({
                statut: 'erreur',
                nom_trouve: produit,
                prix_trouve: 'Non trouvé',
                magasin_trouve: 'Carrefour Arue',
                message_resultat: 'Aucun produit trouvé'
              })
              .eq('id', demande.id);

            continue;
          }

          console.log('Nombre de produits trouvés :', produits.length);

          const produitChoisi = choisirMeilleurProduit(produit, produits);

          console.log('\n==============================');
          console.log('PRODUIT CHOISI');
          console.log('==============================');
          console.log(produitChoisi.texte);

          const prix = extrairePrixProduit(produitChoisi.texte);

          console.log('\n==============================');
          console.log('PRIX EXTRAIT');
          console.log('==============================');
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
              statut: 'termine',
              nom_trouve: produit,
              prix_trouve: prix,
              magasin_trouve: 'Carrefour Arue',
              message_resultat: 'Prix trouvé'
            })
            .eq('id', demande.id);

          console.log('\n==============================');
          console.log('RESULTAT ENVOYE');
          console.log('==============================');
          console.log(produit, '=>', prix);

        } catch (errProduit) {
          console.log('Erreur produit :', errProduit.message);

          await supabase
            .from('demandes-web')
            .update({
              statut: 'erreur',
              nom_trouve: produit,
              prix_trouve: 'Non trouvé',
              magasin_trouve: 'Carrefour Arue',
              message_resultat: errProduit.message
            })
            .eq('id', demande.id);
        }
      }

    } catch (errGlobal) {
      console.log('Erreur globale :', errGlobal.message);
    }

    await page.waitForTimeout(3000);
  }
})();