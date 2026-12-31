# Nieuwsbrief

Bezoekers melden zich voor de nieuwsbrief aan met het formulier op de contactpagina van de website. De module houdt de aanmeldingen bij en verzendt campagnes per e-mail. Alleen abonnees die hun adres hebben bevestigd, ontvangen campagnes. Onder **Nieuwsbrief** in de zijbalk vindt u **Abonnees**, **Lijsten**, **Segmenten**, **Campagnes** en **Instellingen**.

Met het profiel Redactie kunt u campagnes schrijven, voorbeelden bekijken en testberichten verzenden. Al het andere is aan het beheer, zoals de koppen aangeven.

Na het herstel blijven campagnes gepauzeerd totdat de sitebeheerder de lijst met afmeldingen aanlevert of uitdrukkelijk toestemming geeft voor verzending.

## Taken

### Een abonnee zoeken (beheer)

1. Open **Nieuwsbrief › Abonnees**.
2. Typ een adres in **Zoeken op adres** of filter op **Status**, **Taal**, **Lijst**, **Aangemeld vanaf** en **Aangemeld tot en met**.
3. Open een regel voor de **Details**, de **Lijsten** waarop de abonnee staat en de **Toestemmingsgeschiedenis**.

De tegels boven de lijst tonen de aantallen abonnees en de **Aanmeldingen dit uur**. Bij te veel aanmeldingen binnen één uur neemt de website tot het einde van dat uur geen nieuwe aanmeldingen aan. In de melding staat tot wanneer dit duurt.

### Zelf een abonnee toevoegen (beheer)

Vooraf nodig: bij het afzenderaccount staat **Verbinding geverifieerd** ([stap 4 van de Snelstart](quick-start.md#stap-4-het-verzenden-van-e-mails-instellen)). De bevestigingsmail wordt via dat account verzonden.

1. Kies onder **Nieuwsbrief › Abonnees** voor **Abonnee toevoegen**.
2. Vul het veld **E-mailadres** in en kies de **Taal** voor de bevestigingsmail en de nieuwsbrief.
3. Vink onder **Lijsten** de gewenste lijsten aan.
4. Kies **Abonnee toevoegen**.

De nieuwe abonnee krijgt een bevestigingsmail en ontvangt pas na bevestiging de nieuwsbrief. U kunt geen adres toevoegen dat al geabonneerd is, op verzoek is gewist of waarvoor berichten telkens als onbestelbaar terugkomen.

### Abonnees uit een bestand importeren (beheer)

1. Kies onder **Nieuwsbrief › Abonnees** voor **Importeren**.
2. Kies een CSV-bestand of sleep het naar het veld. De kolom `email` is verplicht. De kolommen `name`, `locale`, `list`, `consented_at`, `source` en `evidence` zijn optioneel.
3. Kies bij **Importeren als** voor **In afwachting: stuur de bevestigingsmail**. Kies alleen **Bevestigd: ik heb bewijs van toestemming** als u de toestemming kunt aantonen. Beschrijf het bewijs in het veld dat verschijnt.
4. Kies **Importeren**.

Na afloop ziet u de aantallen bij **Gelezen rijen**, **Aangemaakte abonnees**, **Bevestigingsmails in de wachtrij** en **Overgeslagen rijen**. Bij elke overgeslagen rij staat de reden. Het bestand mag maximaal 50.000 rijen bevatten en hoogstens 5 MB groot zijn.

Als u bij het toevoegen of importeren van abonnees een wachttijd ziet, wacht dan voordat u het opnieuw probeert. Als u het formulier met een ongeldig e-mailadres of zonder het vereiste bewijs van toestemming verzendt, vervangt de foutmelding bij het veld de wachttijd.

### Abonnees exporteren (beheer)

1. Stel onder **Nieuwsbrief › Abonnees** de gewenste filters in. Open op een telefoon eerst **Filters**.
2. Kies **CSV exporteren**.

Wilt u één abonnee een kopie van de eigen gegevens geven? Open de abonneegegevens en kies **Persoonsgegevens downloaden**. Waar de persoon verder nog kan staan, leest u in [Persoonsgegevens: inzage en wissing](personal-data.md).

### Aanpassen wie op welke lijst staat (beheer)

Open voor één persoon de abonneegegevens, vink lijsten aan of uit en kies **Lijsten opslaan**.

Zo wijzigt u meerdere abonnementen tegelijk.

1. Vink de regels aan of kies **Alles op deze pagina selecteren**. Vallen er nog meer abonnees binnen het filter, dan kunt u die ook allemaal selecteren.
2. Kies **Toevoegen aan lijst …** of **Verwijderen uit lijst …** en selecteer de lijst.
3. Voegt u mensen toe, bevestig dan met het selectievakje dat u hun toestemming hebt. Kies vervolgens **Toevoegen aan lijst** of **Verwijderen uit lijst**.

### Lijsten en segmenten maken (beheer)

Met een lijst groepeert u abonnees, bijvoorbeeld per onderwerp. Openbare lijsten staan op het aanmeldformulier en in de persoonlijke nieuwsbriefinstellingen van de abonnee. Besloten lijsten vult u zelf.

1. Open **Nieuwsbrief › Lijsten** en kies **Nieuwe lijst**.
2. Vul bij **Sleutel** een code in met kleine letters, cijfers en koppeltekens. Deze code dient voor import en export. Vul onder **Naam per taal** minstens één naam in.
3. Vink voor een openbare lijst **Deze lijst aanbieden op het aanmeldformulier en in de nieuwsbriefinstellingen van de abonnee** aan.
4. Kies **Lijst opslaan**.

Een segment is een bewaard filter op bevestigde abonnees. U filtert op lijst, taal, herkomst en aanmeldperiode. Open **Nieuwsbrief › Segmenten**, kies **Nieuw segment**, stel het filter in en kies **Segment opslaan**.

### Een campagne schrijven

1. Open **Nieuwsbrief › Campagnes** en kies **Nieuwe campagne**.
2. Vul een **Campagnenaam** in. Alleen uw team ziet die naam.
3. Kies onder **Talen** een taal en vul **Onderwerp**, desgewenst **Voorbeeldtekst in het postvak IN** en vervolgens **Bericht** in. Schrijf altijd een tekst in de standaardtaal. Die tekst verschijnt ook als een vertaling ontbreekt.
4. Kies **Opslaan**. Bekijk met **Voorbeeld** de e-mail op een telefoon of computer, in lichte of donkere weergave en met of zonder naam.

Onder **Bericht** vindt u uitleg over de opmaak. Met `{{name}}` voegt u de opgeslagen naam in. Met `{{name|dear reader}}` verschijnt in dit voorbeeld ‘dear reader’ als de naam ontbreekt. Afbeeldingen voegt u uitsluitend toe via **Afbeelding invoegen** vanuit de mediabibliotheek. Geef ze daar eerst vrij (zie [Media](media.md)).

### Een testbericht verzenden

1. Sla de campagne op.
2. Kies **Test verzenden**, vink maximaal vijf interne adressen aan en kies opnieuw **Test verzenden**.

Testberichten gaan alleen naar de interne ontvangers bij de gegevens van de website-eigenaar, nooit naar abonnees. Zijn er nog geen ontvangers ingesteld, dan meldt het venster dat. Het beheer ziet daar **Website-eigenaar openen**. Met het profiel Redactie vraagt u het beheer een adres in te voeren. U kunt een campagne pas verzenden nadat u de opgeslagen tekst hebt getest.

### Een campagne verzenden of inplannen (beheer)

Vooraf nodig: minstens één abonnee heeft de status **Bevestigd**. Bij het afzenderaccount staat **Verbinding geverifieerd** ([stap 4 van de Snelstart](quick-start.md#stap-4-het-verzenden-van-e-mails-instellen)), en onder **Interne ontvangers** staat een adres voor de test ([stap 3](quick-start.md#stap-3-de-websitenaam-en-de-website-eigenaar-invullen)).

1. Vink in de campagne onder **Ontvangers** de gewenste lijsten aan. Laat alles leeg om alle bevestigde abonnees te bereiken. Met **Beperken met een segment** kunt u de groep verkleinen. Sla uw keuze op.
2. Kies **Verzenden of inplannen**.
3. Kies bij **Wanneer** voor **Nu** of **Later**. Stel bij verzending op een later moment de datum en tijd in volgens de tijdzone van de website.
4. Controleer het aantal ontvangers en de geschatte duur. Bevestig met **Naar … abonnees verzenden**.

Bij het inplannen ligt de tekst vast. Wie zich afmeldt voordat het eigen bericht is verzonden, ontvangt het niet meer.

### De verzending pauzeren, hervatten of annuleren (beheer)

Kies tijdens de verzending **Pauzeren**. Met **Hervatten** gaat de verzending verder waar die stopte. Niemand krijgt het bericht dubbel. Met **Campagne annuleren** stopt u alle berichten die nog wachten. Verzonden berichten kunt u niet terughalen.

### Mislukte verzendingen controleren (beheer)

Open bij een verzonden of lopende campagne **Ontvangers bekijken** of **Mislukte tonen**. Daar kunt u kiezen voor **Mislukte berichten van deze campagne opnieuw proberen**.

## Statussen en hun betekenis

Bij abonnees ziet u de volgende statussen.

- **In afwachting** betekent dat de aanmelding nog niet is bevestigd. De abonnee ontvangt geen campagnes.
- Bij **Bevestigd** ontvangt de abonnee campagnes.
- Bij **Afgemeld** is het abonnement beëindigd. Alleen de persoon zelf kan zich op de website opnieuw aanmelden.
- Bij **Onbestelbaar** is de bezorging op dit adres definitief mislukt.
- Bij **Geblokkeerd** hebt u het adres geblokkeerd. Ook na een nieuwe aanmelding ontvangt dit adres nooit meer de nieuwsbrief.
- In de **Prullenbak** ontvangt de abonnee geen nieuwsbrief meer en vervalt de bevestigingslink.

Bij campagnes ziet u hoe ver de verzending is.

- Aan een **Concept** kunt u nog schrijven. Slaat u een ingeplande campagne op, dan wordt die weer een concept.
- Bij **Ingepland** wacht de campagne op het verzendtijdstip.
- Bij **Wordt verzonden** gaan de berichten de deur uit.
- Bij **Gepauzeerd** ligt de verzending tijdelijk stil. Bij de campagne staat waarom, bijvoorbeeld vanwege een pauze onder **E-mail › Instellingen** of te veel onbestelbare berichten.
- **Verzonden** en **Geannuleerd** zijn eindstanden. Wijzigen kan niet meer, **Dupliceren** wel.
- Bij **Gedeeltelijk verzonden** is een deel van de verzending mislukt.

‘Verzonden’ betekent dat de mailserver het bericht heeft aangenomen. Daarmee weet u nog niet of het in het postvak van de ontvanger is aangekomen.

## Fouten herstellen

- Per ongeluk een abonnee naar de prullenbak verplaatst? Open **Prullenbak**, selecteer de abonnee en kies **Herstellen**. De vorige status keert terug.
- Wilt u iemand voorgoed wissen? Verplaats de abonnee eerst naar de prullenbak en kies daar **Definitief verwijderen**. Alleen een controlewaarde van het adres blijft bewaard. Daarmee voorkomt de website dat u het adres bij een volgende import per ongeluk weer toevoegt. U kunt dit niet terugdraaien. De andere plekken staan in [Persoonsgegevens: inzage en wissing](personal-data.md).
- Een ingeplande campagne gewijzigd? Bij het opslaan vervalt de planning. Verzend een nieuwe test en plan de campagne opnieuw in.
- Gaat een campagne naar de verkeerde lijsten? Pauzeer of annuleer de campagne meteen. Verzonden berichten kunt u niet terughalen.
- Bij het verwijderen van een lijst blijven de mensen geabonneerd. Hun koppelingen met de lijst verdwijnen voorgoed. U kunt een lijst niet verwijderen zolang een concept, een ingeplande campagne of een lopende campagne de lijst gebruikt.

## Gerelateerde instellingen

Alleen het beheer ziet de instellingen. Onder **Nieuwsbrief › Instellingen** ziet u of u nieuwsbrieven kunt verzenden en of het aanmeldformulier op de website staat. Het formulier blijft verborgen als de module uitstaat, er geen afzenderaccount klaar is, de verzending is gepauzeerd, er een veiligheidsblokkade geldt wegens onbestelbare berichten of er geen openbare lijst is.

De verzending hangt af van een geverifieerd afzenderaccount en de bezorgstatus bij [E-mail](email.md). Interne testadressen vindt u bij de gegevens van de website-eigenaar onder [Instellingen](website.md). Alleen het beheer kan beide wijzigen. Het beheer schakelt ook de module in of uit onder **Modules**. Bij uitschakeling blijven alle gegevens bewaard.

Terug naar de [inhoudsopgave](README.md).
