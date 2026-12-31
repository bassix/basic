# E-mail

Hier vindt u alle e-mails die uw website verzendt, van antwoorden op contactaanvragen en nieuwsbrieven tot uitnodigingen, wachtwoordlinks en meldingen. U ziet of de verzending is gelukt en kunt een bericht zo nodig opnieuw verzenden. Ook beheert u hier het postvak vanwaaruit de website berichten verzendt. Onderaan de zijbalk vindt u onder **E-mail** de onderdelen **Postvak uit**, **Bezorging** en **Instellingen**.

De taken in dit hoofdstuk zijn voor het beheer, op één na: [Nagaan of een bericht is verzonden](#nagaan-of-een-bericht-is-verzonden). Iedereen die in de beheeromgeving kan inloggen, kan **Postvak uit** openen. Met het profiel Redactie of Contactservice ziet u alleen de status van de berichten van uw eigen werkgebied. Alleen met het profiel Beheer ziet u de ontvangers, inhoud en acties en hebt u toegang tot **Bezorging** en **Instellingen**. Naast **Postvak uit** ziet u hoeveel verzendingen zijn mislukt, bijvoorbeeld ‘mislukt: 2’.

## Taken

### Nagaan of een bericht is verzonden

1. Open **E-mail › Postvak uit**.
2. Kies een van de tabbladen **Alle**, **Problemen**, **Wachtend** en **Verzonden**. Het tabblad **Kopie niet opgeslagen** verschijnt alleen als er iets mis is met de kopieën.
3. Gebruik **Ontvanger of onderwerp zoeken**. Met het profiel Redactie of Contactservice heet het veld **Onderwerp zoeken** en vindt het geen ontvangers. Onder **Filters** kunt u ook filteren op **Soort**, **Verzonden vanaf** en **Verzonden tot en met**.
4. Open een bericht. Bovenaan ziet u de status. Het beheer ziet onder **Bezorging** ook de stappen in de volgorde waarin ze plaatsvonden. Met het profiel Redactie of Contactservice staat er in plaats daarvan ‘Uw rechten tonen alleen de status van een e-mail.’

Ging er iets mis? Bovenaan leest het beheer wat de oorzaak is en wat eraan te doen is, bijvoorbeeld ‘Controleer het adres van de ontvanger.’

### Een bericht opnieuw verzenden

1. Open het bericht in **Postvak uit**.
2. Kies **Opnieuw verzenden** en bevestig.
3. Volg de verzending via **Nieuwe e-mail openen**.

De website maakt een nieuw bericht op basis van de oorspronkelijke bron. De inhoud kan dus afwijken. Het eerdere bericht blijft in de lijst. Is de uitkomst onbekend, vraag dan eerst bij de ontvanger na of het bericht is aangekomen. Zo voorkomt u dubbele e-mail. Is de bron definitief verwijderd, bijvoorbeeld een reactie, dan kunt u het bericht niet opnieuw verzenden.

### Een verzonden bericht bekijken

Open het bericht. Onder **Inhoud** vindt u **HTML-voorbeeld** en **Voorbeeld als platte tekst**. Met **.eml downloaden** bewaart u het bericht als bestand. Berichten met een persoonlijke link, zoals uitnodigingen en links voor wachtwoordherstel, worden nooit opgeslagen. U kunt de inhoud daarvan dus niet bekijken. Dat geldt ook voor een melding over een reactie of een toegewezen contactaanvraag zodra de reactie, het account van de schrijver of de aanvraag definitief is verwijderd: de regel blijft staan met ontvanger, tijdstip en status, maar zonder onderwerp en tekst.

Onder **Technische details** vindt het beheer de **Bericht-ID**. Met **Kopiëren** zet u die op het klembord. De ID hoort op elke mailserver bij dit ene bericht. Geef de ID door aan uw e-mailaanbieder of aan die van de ontvanger. Dan is het bericht daar in het logboek terug te vinden. Het is een lange reeks letters en cijfers met daarachter het domein van uw afzenderadres, bijvoorbeeld `<01a2…@uw-domein.nl>`. Bij berichten van vóór versie 3.12 staat aan het eind `@basic.invalid`.

### Het afzenderaccount instellen

1. Open **E-mail › Instellingen**. Het onderdeel **Afzenderaccount** staat bovenaan.
2. Vul onder **Accountidentiteit** de velden **Accountnaam** en **Naam van afzender** in. De naam van de afzender is de naam die ontvangers zien.
3. Vul onder **Uitgaande e-mail (SMTP)** de gegevens van uw e-mailaanbieder in. Het gaat om **Serverhost**, **Poort**, **Verbindingsbeveiliging** (TLS, STARTTLS of NONE), **Gebruikersnaam** en **Nieuw wachtwoord**.
4. Kies onderaan elk gewijzigd onderdeel **Opslaan**.
5. Kies onder **SMTP-verificatie** voor **SMTP verifiëren en activeren**. Als het lukt, ziet u ‘SMTP-verificatie is geslaagd en dit account is nu geselecteerd.’
6. Kies onder **Testbericht verzenden** bij **E-mailadres ontvanger** een adres en kies **Testbericht verzenden**.

De testadressen zijn de interne ontvangers bij de gegevens van de website-eigenaar. Zie [Instellingen](website.md). Is de lijst leeg, voeg daar dan eerst een ontvanger toe. Laat bij latere wijzigingen **Nieuw wachtwoord** leeg om het bewaarde wachtwoord te behouden.

### Een kopie bewaren in de map met verzonden berichten

1. Open **E-mail › Instellingen** en ga naar het onderdeel **Inkomende e-mail**. Vul **Inkomende e-mail (IMAP)** in zoals bij de uitgaande e-mail. Kies TLS bij **Verbindingsbeveiliging** en 993 bij **Poort**; STARTTLS wordt niet ondersteund voor het lezen van e-mail, zoals de tekst onder **Verbindingsbeveiliging** aangeeft. Kies dan **Opslaan**.
2. Kies onder **IMAP en mappen controleren** voor **IMAP controleren**. Daarna verschijnen de mappen van het postvak. Dat bewijst nog niet dat kopieën worden opgeslagen: de achtergrondservice moet met dezelfde PHP draaien. Wordt een kopie niet opgeslagen, dan noemt **Postvak uit** de reden.
3. Kies bij **Kopie van verzonden berichten** voor **Via IMAP opslaan**. Selecteer de map bij **IMAP-map Verzonden**.
4. Kies **Opslaan**.

Bewaart uw aanbieder zelf al een kopie? Kies dan **Kopie door de aanbieder verwacht**. Met **Geen automatische kopie** wordt niets opgeslagen.

### De verzending onderbreken

1. Open **E-mail › Instellingen**. Vink onder **Beleid voor verzenden en antwoorden** de optie **Verzenden pauzeren** aan en kies **Opslaan**.
2. Haal het vinkje weg en sla opnieuw op om verder te gaan met verzenden.

Tijdens de pauze blijven wachtende berichten in de wachtrij.

### Het aantal e-mails per uur beperken

1. Open **E-mail › Instellingen** en ga naar het onderdeel **Verzendlimiet**.
2. Vul bij **Verzonden mails per uur** een geheel getal in en kies **Opslaan**.

Alle e-mails van de website tellen mee, ook nieuwsbrieven. Is het aantal bereikt, dan wachten volgende berichten in **Postvak uit** en gaan ze later weg. Uw e-mailaanbieder heeft ook een limiet. Kies daarom een lager getal.

### Het verzenddomein en geblokkeerde adressen controleren

1. Open **E-mail › Bezorging**.
2. Onder **Verzenddomein** ziet u voor SPF, DKIM, DMARC en MX telkens **Gevonden**, **Ontbreekt**, **Aandacht nodig** of **Niet gecontroleerd**. Kies **Opnieuw controleren** nadat uw aanbieder iets heeft gewijzigd.
3. Mag een adres weer e-mail ontvangen? Selecteer het onder **Geblokkeerde adressen** en kies **Blokkade opheffen**.

Een adres wordt geblokkeerd als binnen 7 dagen twee verschillende berichten aan dat adres terugkomen. Het volgende bericht mislukt, omdat het adres op de blokkeerlijst staat. De lijst toont een adres alleen zolang iemand op de website het gebruikt (account, wachtende registratie, klant, abonnee) of zolang er in **Postvak uit** nog een bericht aan dat adres staat. Anders staat er **Gewist adres** en blijft de blokkade gelden. Dat gebeurt meteen wanneer de persoon het adres wijzigt of definitief wordt verwijderd. Opruimen hoeft niet: na **Blokkade opheffen** kan het adres weer e-mail ontvangen.

Komen veel nieuwsbrieven onbestelbaar terug, dan stopt de verzending van nieuwsbrieven en verschijnt de optie **Nieuwsbriefverzending hervatten**. Bij een oude lijst kan één nieuwsbrief al genoeg zijn. Schoon de lijst op voordat u hervat, zie [Nieuwsbrief](newsletter.md). Contactberichten en systeemmeldingen blijven gewoon uitgaan.

### Als de mailserver niet antwoordt

Uw website wacht een paar seconden op het postvak onder **Inkomende e-mail (IMAP)** en gaat dan verder. E-mails worden gewoon verzonden, want daarvoor dient de server onder **Uitgaande e-mail (SMTP)**. Nieuwe pogingen gaan vanzelf:

- Antwoorden en teruggekomen e-mails worden binnen ongeveer een minuut opgehaald zodra de server antwoordt.
- Een kopie voor de map met verzonden berichten wacht. Op de pagina van de e-mail staat onder **Bezorging** dan **Kopie wacht** met de reden. De volgende poging komt na een minuut, latere na steeds langere pauzes van hoogstens zes uur. Na drie dagen toont de e-mail **Kopie niet opgeslagen**.

1. Kies **IMAP controleren**. Zegt de melding dat de mailserver niet antwoordt, kijk dan **Serverhost**, **Poort** en **Verbindingsbeveiliging** na.
2. Kloppen de gegevens, vraag uw mailprovider dan of er een storing is.
3. Open zodra de server antwoordt elke e-mail met **Kopie niet opgeslagen** en kies **De kopie opnieuw opslaan**.

De melding kan ook zeggen dat de website op deze server geen postvak kan openen, omdat er een functie van PHP ontbreekt. Aan uw toegangsgegevens ligt het dan niet en e-mails worden gewoon verzonden. Open **Details** bij de melding, vraag uw hostingprovider om wat daar staat en kies daarna opnieuw **IMAP controleren**.

## Statussen en hun betekenis

| Status | Betekenis |
|---|---|
| Wachtend | Het bericht staat in de wachtrij. |
| Wordt verzonden | De website draagt het bericht over aan de mailserver. |
| Verzonden | De mailserver heeft het bericht aangenomen. Of het in het postvak van de ontvanger is beland, weet u daarmee nog niet. |
| Niet verzonden | De verzending is mislukt. Op de pagina staat waarom. In productie wordt alleen dit bericht tegengehouden als de ontvanger ontbreekt of het domein gereserveerd is. Corrigeer de ontvanger bij de gegevens van de website-eigenaar. |
| Niet bevestigd | Het is onbekend of het bericht is verzonden. |
| Onbestelbaar | De server van de ontvanger heeft het bericht later teruggestuurd. Op de pagina staat ‘Deze e-mail is als onbestelbaar teruggekomen’. |
| Geweigerd | De server van de ontvanger heeft het bericht op grond van zijn regels geweigerd. |
| Vertraagd | Het bericht is nog onderweg. Er volgt automatisch een nieuwe poging. |
| Gepauzeerd | De verzending is onderbroken of de verzendlimiet is bereikt. |
| Geannuleerd | De verzending is vooraf afgebroken en het bericht gaat niet meer uit, bijvoorbeeld een wachtende melding over een reactie die definitief is verwijderd. |
| Testmodus | Deze installatie bezorgt geen berichten bij ontvangers. |
| Kopie niet opgeslagen | Het bericht is verzonden. De kopie kon niet in de map met verzonden berichten worden bewaard. |

In de instellingen ziet u per verbinding **Verbinding geverifieerd** of **Niet geverifieerd** en **Wachtwoord opgeslagen** of **Geen wachtwoord opgeslagen**.

## Fouten herstellen

- Hebt u de server, poort, gebruikersnaam of het wachtwoord gewijzigd? Controleer het account opnieuw met **SMTP verifiëren en activeren**.
- Blijven de knoppen voor verificatie en het testbericht grijs? Sla eerst uw wijzigingen op.
- Ziet u **Kopie niet opgeslagen**? Verifieer IMAP en controleer de map. Open daarna het bericht en kies **De kopie opnieuw opslaan**. Er gaat geen nieuw bericht uit.
- Heeft iemand anders intussen het account gewijzigd? Kies **Nieuwste versie laden**. Uw concept blijft bewaard totdat u de gegevens opnieuw laadt.

## Gerelateerde instellingen

Hoeveel e-mails er in het postvak uit mogen wachten, stelt u in onder **Instellingen › Formulierbeveiliging**. De openbare voettekst in elke e-mail en de interne ontvangers komen uit de gegevens van de website-eigenaar bij [Instellingen](website.md). U vindt **Handtekeningen per taal** in het onderdeel **Afzenderaccount**. Antwoorden op contactaanvragen stelt u in bij [Contact](contact.md), de verzending van nieuwsbrieven bij [Nieuwsbrief](newsletter.md).

Terug naar de [inhoudsopgave](README.md).
