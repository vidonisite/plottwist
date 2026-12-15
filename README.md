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
prickad markering med administratörens namn. Borttagningarna är mjuka och
ändrar inte befintliga ägarbaserade raderingsfunktioner.

Skapa en Appwrite-tabell för adminborttagningar med ID som konfigureras i
`APPWRITE_ADMIN_DELETIONS_TABLE_ID`. Den behöver strängkolumnerna `adminId`
(64 tecken), `dayKey` (10 tecken) och `messageId` (64 tecken). Aktivera Row
Security och ge inte klientroller tabellbehörigheter. Skapa funktionen från
`functions/admin-deletions`, tillåt inloggade användare att köra den och
konfigurera `APPWRITE_API_KEY`, `APPWRITE_DATABASE_ID`, `APPWRITE_USERS_TABLE_ID`,
`APPWRITE_MESSAGES_TABLE_ID` och `APPWRITE_ADMIN_DELETIONS_TABLE_ID`. API-nyckeln
behöver läsa användarprofiler och adminborttagningstabellen, skapa och ta bort
kvotposter där samt läsa och uppdatera meddelanderader. Funktionen kontrollerar
att profilen har `admin: true` och använder unika kvotposter för att hindra
samtidiga anrop från att överskrida dagsgränsen. Sätt
`VITE_APPWRITE_ADMIN_DELETIONS_FUNCTION_ID` till funktions-ID:t i appens
byggmiljö och bygg om appen.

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
