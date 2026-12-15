# PLOT TWIST

En React + Vite-prototyp för PLOT TWIST.

## Starta lokalt i Codespaces

```bash
npm install
npm run dev
```

Öppna porten som Codespaces visar. Välj gärna att göra porten synlig endast för dig medan du utvecklar.

## Bygg för publicering

```bash
npm run build
```

Den färdiga webbappen hamnar i `dist/`.

## Pushnotiser

Pushnotiser för nya chattmeddelanden kräver HTTPS (eller localhost), tillåtelse
från webbläsaren och att appen har öppnats minst en gång på enheten. På Windows
behöver notiser även vara tillåtna för webbläsaren i Windows-inställningarna.

### Appwrite

#### Röstsamtal

Röstsamtal använder den befintliga `call_signals`-tabellen med ID
`6aef5ebd003a301c8bae` i databasen `6adf8b78003b4b9d6b30`. Klientens
`VITE_APPWRITE_DATABASE_ID` ska därför vara `6adf8b78003b4b9d6b30`.
Tabellen använder bara fälten `conversationId`, `senderId`, `recipientId`,
`type` och `payload`; ge `payload` tillräcklig stränglängd för en SDP-offer,
minst 16 KB. Inga nya tabeller eller funktioner behövs.

Aktivera **Row Security** och ge inga klientroller tabellbehörigheterna
**Create**, **Read**, **Update** eller **Delete**. Tabellbehörigheter gäller
alla signalrader, medan radbehörigheter bara gäller den enskilda raden.
Klienten skickar signaler via den befintliga `push-notifications`-funktionen.
Funktionen kontrollerar att avsändare och mottagare är de två medlemmarna i en
privat konversation och skapar raden med Appwrite-behörigheter för endast dessa två:
`Permission.read(Role.user(id))` och `Permission.delete(Role.user(id))`.
Signalrader uppdateras inte; svar och ICE-kandidater skapas som separata rader.
Klientens listning och Realtime-prenumeration begränsas av radbehörigheterna.
Skapa ett index på `recipientId` så att inkommande och gamla signaler kan
hämtas effektivt.

För inkommande samtals-push återanvänds `functions/push-notifications`.
Lägg till funktionsvariabeln `APPWRITE_CALL_SIGNALS_TABLE_ID` med värdet
`6aef5ebd003a301c8bae` och lägg till denna databas-trigger på samma befintliga
funktion:
`databases.6adf8b78003b4b9d6b30.tables.6aef5ebd003a301c8bae.rows.*`.
Funktionen skickar notis endast för `offer`; övriga signaler skickar inga
notiser. Notisklick öppnar den aktuella privata konversationen.

STUN används som standard. Om TURN behövs kan klientbygget konfigureras med
`VITE_WEBRTC_TURN_URL`, `VITE_WEBRTC_TURN_USERNAME` och
`VITE_WEBRTC_TURN_CREDENTIAL`. Vite-variabler är synliga för klienter; använd
kortlivade TURN-legitimationer, inte permanenta serverhemligheter.

Profilbildsval sparas på den befintliga användarraden. Lägg till tre valfria
String-kolumner i `USERS_TABLE_ID`: `avatarStyle` (max 20 tecken),
`avatarOptions` (max 2048 tecken) och `avatarSeed` (max 128 tecken). Klienten
visar DiceBear-stilen `initials` deterministiskt för rader som saknar dessa
värden, så befintliga konton behöver inte migreras. Anpassade avatarer använder
DiceBear API v10.

#### Christmas-eventets julgran

Under Christmas-eventet visas en gemensam julgran bredvid kameran. Efter att
ha tagit ett foto kan användaren välja **Häng på julgranen** och klicka på en
plats på granen. Fotot och dess placering sparas i den befintliga
`TWISTS_BUCKET_ID`-bucketen och `MESSAGES_TABLE_ID`-tabellen; inga nya tabeller
eller kolumner behövs. Bilder som hängs upp är synliga för alla inloggade
användare.

Twist-text och videohastighet sparas som JSON-sidecar-filer i den befintliga
`TWISTS_BUCKET_ID`-bucketen. Ingen ny tabell eller kolumn behövs. Om bucketens
filändelse-allowlist är aktiverad behöver den tillåta `.json` utöver bild- och
videoformaten; filbehörigheterna sätts per fil av appen.

1. Skapa en tabell, till exempel `push_subscriptions`, i appens databas med
   strängkolumnerna `userId` (högst 64 tecken), `endpoint` (högst 2048 tecken)
   och `subscription` (högst 4096 tecken). Lägg till ett index på `userId`.
   Ge inga klientroller läs- eller skrivrättigheter till tabellen.
2. Skapa en Appwrite-funktion från `functions/push-notifications` med Node.js
   och ge inloggade användare rätt att köra funktionen. Konfigurera en
   databas-händelsetrigger för nya rader i meddelandetabellen:
   `databases.<databaseId>.tables.<messagesTableId>.rows.*`.
3. Skapa en API-nyckel med behörighet att läsa medlemmar och läsa, skapa,
   uppdatera och ta bort rader i prenumerationstabellen. Lägg till följande
   funktionsvariabler:
   `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID`, `APPWRITE_MESSAGES_TABLE_ID`,
   `APPWRITE_CONVERSATION_MEMBERS_TABLE_ID`,
   `APPWRITE_PUSH_SUBSCRIPTIONS_TABLE_ID`, `VAPID_PUBLIC_KEY`,
   `VAPID_PRIVATE_KEY` och `VAPID_SUBJECT` (t.ex. `mailto:du@example.com`).
   `APPWRITE_CONVERSATIONS_TABLE_ID` och `APPWRITE_USERS_TABLE_ID` behövs också.
   API-nyckeln behöver skapa rader i `call_signals` samt läsa konversations-,
   medlemskaps- och användartabellerna för att validera deltagarna och skicka
   pushnotiser.
   `APPWRITE_FUNCTION_API_ENDPOINT` och `APPWRITE_FUNCTION_PROJECT_ID` sätts
   av Appwrite.
4. Generera VAPID-nycklar med `npx web-push generate-vapid-keys` i
   `functions/push-notifications` och använd samma publika nyckel i appens
   byggmiljö som `VITE_VAPID_PUBLIC_KEY`. Sätt även
   `VITE_APPWRITE_PUSH_FUNCTION_ID` till funktions-ID:t innan appen byggs.
5. Distribuera funktionen och bygg/publicera appen på HTTPS. Användaren kan
   sedan slå på notiser under **Inställningar**. En ny meddelanderad skickar en
   notis till alla prenumererade medlemmar utom avsändaren.

#### Husdjur

Husdjur delas i den befintliga `MESSAGES_TABLE_ID`-tabellen som rader med
`type: pet` och det reserverade `conversationId: plot-twist-pets`. Alla
inloggade användare kan läsa gården; varje användares husdjursrad kan bara
ändras eller tas bort av dess ägare. Ingen ny tabell, kolumn eller Appwrite-
funktion behövs. Måltiderna följer svensk tid (`Europe/Stockholm`) kl. 08, 13
och 15. Gården fyller huvudpanelen med ett animerat 3D-perspektivlandskap.
Hovra över ett djur för att se djurets och ägarens namn. Klicka på ett djur för
att öppna menyn med mata, släng och byt namn. Matning öppnar den befintliga
Twist-kameran i ett litet fönster ovanpå gården; bilden används bara lokalt och
skickas eller laddas inte upp.

Husdjursbilder läses i nummerordning från `public/pets/`: `pet1.png`,
`pet2.png`, `pet3.png` och så vidare. Lägg till nya bilder med nästa nummer;
valen upptäcks automatiskt. Om en sparad bild saknas visas en tass som reserv.
Varje användare kan ha högst tre husdjur. De kostar 20, 70 respektive 150
Twist Score. Ägaren kan klicka på sitt djur för att mata det med kameran, slänga
det med skräpanimationen och få tillbaka köpesumman eller byta namn.

#### Skicka en PLOT TWIST-uppdatering

En administratör kan skicka en pushnotis i adminpanelen eller genom att skapa
en rad i den befintliga
`MESSAGES_TABLE_ID`-tabellen. Sätt `type` till `plot_twist_update` eller
`plot-twist-update`, `text` till notistexten (högst 800 tecken) och
`senderId` till administratörens Appwrite-användar-ID. Skriv `[twistscore]`
i texten där mottagarens aktuella TwistScore ska visas, till exempel
`Du har [twistscore] twistscore`. Skriv `[twistscoreleft]` för skillnaden till
poängen hos personen ovanför mottagaren i leaderboarden, till exempel `Du har
[twistscoreleft] kvar`. Skriv `[userabove]` för användaren som ligger direkt
ovanför mottagaren, till exempel `Du ligger efter [userabove]`. Värdet visas
som `@username`; på första plats blir det `Ingen`. För personen på första plats
är `[twistscoreleft]` `0`. Varje mottagare får sina egna värden i notisen. Om
tabellen kräver `conversationId`, använd ett reserverat ID som inte tillhör en
riktig konversation, till exempel `plot-twist-updates`. Funktionen kontrollerar
att avsändarens användarprofil har `admin: true` och skickar notisen till alla
aktiva pushprenumerationer. Endast användare som har aktiverat pushnotiser får
den. Ingen ny tabell eller kolumn behövs.

Adminpanelen öppnas med sköldikonen bredvid leaderboarden. Där kan administratörer
granska textmeddelanden som matchar sökord, skicka en emoji-prank till användare
som har appen öppen eller bara till andra administratörer, slå på ett lokalt
färgfilter, installera den senaste appversionen och starta om för alla samt skapa
PLOT TWIST-uppdateringar. Färgfilterinställningen sparas per admin i webbläsaren
och har en justerbar opacitet på 5–65 %. Det påverkar inte interaktioner
eller Twist-media. En administratör kan skicka
ett prank varannan minut. Emoji-pranken visas i sju sekunder och kan stängas
tidigare. Modereringssökorden sparas lokalt i webbläsaren där de läggs till.

#### Adminborttagningar

Administratörer kan öppna ett meddelandes snabbmeny och välja **Släng i skräp**
för textmeddelanden, foton, videor, Twistar och spelinbjudningar. På julgranen
öppnar administratören fotot och väljer samma åtgärd. Varje administratör får
tre borttagningar per kalenderdag i tidszonen `Europe/Stockholm`. Borttagna
meddelanden döljs för vanliga användare; andra administratörer ser en tonad,
prickad markering med administratörens namn. Återställning tar bort
adminmarkeringen utan att återställa dagens kvot. Meddelanderaden ändras inte.

Ingen Appwrite-funktion behövs. Skapa ett Appwrite-team och lägg till de
administratörer som ska få radera. Sätt `VITE_APPWRITE_ADMIN_TEAM_ID` till
teamets ID och `VITE_APPWRITE_ADMIN_DELETIONS_TABLE_ID` till tabellens ID i
appens byggmiljö.

Använd tabellen för adminborttagningar och behåll befintliga String-kolumner
`adminId` (64 tecken), `dayKey` (10 tecken) och `messageId` (64 tecken). Lägg
till `recordType` (8 tecken, krävs), `conversationId` (64 tecken, valfri) och
`deletedByName` (128 tecken, valfri). `recordType` är `quota` eller `deletion`.
Skapa index för `recordType` + `conversationId` och
`recordType` + `adminId` + `dayKey`.

Aktivera Row Security. Sätt tabellbehörigheterna till **Read: Users**,
**Create: admin-teamet** och **Delete: admin-teamet**; lämna **Update** utan
behörighet. Appwrite behöver tabellens läsbehörighet för att klienten ska kunna
lista markeringarna. Det innebär också att alla inloggade kan läsa kvotraderna
i den här tabellen, men bara admin-teamet kan skapa eller ta bort rader.
Appens `admin: true`-profil styr vilka som ser adminverktygen; Appwrite-teamet
styr själva skrivbehörigheten.

Uppdatera appens byggvariabler och bygg/publicera appen. Gamla
funktionsbaserade adminborttagningar som redan har ändrat meddelanderader
migreras inte automatiskt.

### Grupphantering

Gruppmedlemmar hanteras via en Appwrite-funktion så att klienten inte behöver
skriv- eller borttagningsbehörighet till medlemsrader. Skapa och distribuera
funktionen från `functions/group-membership` och tillåt inloggade användare att
köra den. Konfigurera funktionsvariablerna `APPWRITE_API_KEY`,
`APPWRITE_DATABASE_ID`, `APPWRITE_CONVERSATIONS_TABLE_ID`,
`APPWRITE_CONVERSATION_MEMBERS_TABLE_ID` och `APPWRITE_CONTACTS_TABLE_ID`.
API-nyckeln behöver läsa konversations-, medlems- och kontakttabellerna samt
skapa och ta bort rader i medlemskapstabellen.

Sätt `VITE_APPWRITE_GROUP_MEMBERSHIP_FUNCTION_ID` till funktions-ID:t i appens
byggmiljö och bygg om appen. Funktionen kontrollerar att den anropande
användaren är gruppmedlem; nya medlemmar måste vara accepterade kontakter.
