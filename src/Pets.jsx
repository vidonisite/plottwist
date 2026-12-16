import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  Check,
  PawPrint,
  Pencil,
  Plus,
  Trash2,
  Utensils,
  X,
} from "lucide-react";
import { Permission, Query, Role } from "appwrite";

import {
  client,
  tablesDB,
  DATABASE_ID,
  MESSAGES_TABLE_ID,
  PETS_TABLE_ID,
} from "./lib/appwrite.js";
import { stableId } from "./lib/stableId.js";
import AdminDeletionEffects, {
  getAdminDeletionAnimationDuration,
} from "./components/AdminDeletionEffects.jsx";
import Camera from "./Camera.jsx";
import "./Pets.css";

const PETS_CONVERSATION_ID = "plot-twist-pets";
const PET_TIME_ZONE = "Europe/Stockholm";
const MEAL_HOURS = [8, 13, 15];
const PET_PRICES = [20, 70, 150];
const LEGACY_PET_TYPES = {
  cat: "🐱",
  dog: "🐶",
  rabbit: "🐰",
  hamster: "🐹",
  bird: "🐦",
};

function imageExists(src) {
  return fetch(src, { method: "HEAD", cache: "no-store" }).then(
    (response) =>
      response.ok &&
      response.headers.get("content-type")?.startsWith("image/png") === true,
  );
}

async function findPetTypes() {
  const petTypes = [];
  let consecutiveMissingImages = 0;

  for (let number = 1; number <= 100; number += 1) {
    const image = `/pets/pet${number}.png`;
    if (!(await imageExists(image))) {
      consecutiveMissingImages += 1;
      if (consecutiveMissingImages === 3) break;
      continue;
    }

    consecutiveMissingImages = 0;

    petTypes.push({
      id: `pet${number}`,
      name: `Djur ${number}`,
      emoji: "🐾",
      image,
    });
  }

  return petTypes;
}

function getPetType(animalId, petTypes) {
  return (
    petTypes.find((petType) => petType.id === animalId) || {
      id: animalId,
      name: animalId,
      emoji: LEGACY_PET_TYPES[animalId] || "🐾",
      image: petTypes[0]?.image || "",
    }
  );
}

function getStockholmClock(date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: PET_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );

  return {
    dateKey: `${values.year}-${values.month}-${values.day}`,
    hour: Number(values.hour),
  };
}

function getDueMealKeys(pet, date) {
  const { dateKey, hour } = getStockholmClock(date);
  const fedMealKeys = new Set(pet.fedMealKeys || []);

  return MEAL_HOURS.filter((mealHour) => hour >= mealHour)
    .map((mealHour) => `${dateKey}-${mealHour}`)
    .filter((mealKey) => !fedMealKeys.has(mealKey));
}

function getNextMealLabel(date) {
  const { hour } = getStockholmClock(date);
  const nextMealHour = MEAL_HOURS.find((mealHour) => hour < mealHour);

  return nextMealHour
    ? `Nästa mat kl. ${String(nextMealHour).padStart(2, "0")}:00`
    : "Nästa mat kl. 08:00 i morgon";
}

function getPetSpeech(pet, date) {
  const ownerName = pet.ownerName.trim() || "min person";
  const ownerMention = ownerName.startsWith("@") ? ownerName : `@${ownerName}`;
  const messages = getDueMealKeys(pet, date).length
    ? [`Ge mig mat, ${ownerMention}!`, `Jag är hungrig, ${ownerMention}!`]
    : [
        `${ownerMention}, du är min favoritperson!`,
        `Jag tycker om dig, ${ownerMention}!`,
        `${ownerMention}, du är bäst!`,
      ];

  return messages[Math.floor(Math.random() * messages.length)];
}

function parsePetRow(row, tableId) {
  let pet;
  if (tableId === MESSAGES_TABLE_ID) {
    if (
      row?.type !== "pet" ||
      row.conversationId !== PETS_CONVERSATION_ID ||
      typeof row.text !== "string"
    )
      return null;

    try {
      pet = JSON.parse(row.text);
    } catch (error) {
      console.error("Ett husdjur kunde inte läsas:", error);
      return null;
    }
  } else {
    pet = row;
  }

  if (
    !pet ||
    typeof pet.ownerId !== "string" ||
    typeof pet.animalId !== "string" ||
    (!/^pet[1-9]\d*$/.test(pet.animalId) &&
      !Object.hasOwn(LEGACY_PET_TYPES, pet.animalId)) ||
    typeof pet.name !== "string" ||
    !pet.name.trim()
  )
    return null;

  return {
    ...pet,
    name: pet.name.trim(),
    ownerName: typeof pet.ownerName === "string" ? pet.ownerName : "",
    fedMealKeys: Array.isArray(pet.fedMealKeys) ? pet.fedMealKeys : [],
    rowId: row.$id,
    rowKey: `${tableId}:${row.$id}`,
    tableId,
  };
}

function sortPets(pets) {
  return pets.sort((first, second) =>
    first.name.localeCompare(second.name, "sv"),
  );
}

function updatePetList(pets, pet) {
  return sortPets([
    ...pets.filter((currentPet) => currentPet.rowKey !== pet.rowKey),
    pet,
  ]);
}

function getPetSlot(pet) {
  return Number.isInteger(pet.slot) &&
    pet.slot >= 0 &&
    pet.slot < PET_PRICES.length
    ? pet.slot
    : 0;
}

function getPetPaidScore(pet) {
  if (Number.isSafeInteger(pet.paidTwistScore) && pet.paidTwistScore >= 0) {
    return pet.paidTwistScore;
  }

  return Number.isInteger(pet.slot) &&
    pet.slot >= 0 &&
    pet.slot < PET_PRICES.length
    ? PET_PRICES[pet.slot]
    : 0;
}

function getStoredPet(pet) {
  const {
    rowId: _rowId,
    rowKey: _rowKey,
    tableId: _tableId,
    ...storedPet
  } = pet;
  return storedPet;
}

function getPetUpdateData(pet, updatedPet) {
  const storedPet = getStoredPet(updatedPet);
  return pet.tableId === MESSAGES_TABLE_ID
    ? { text: JSON.stringify(storedPet) }
    : storedPet;
}

function PetImage({ petType, imageClassName = "", large = false }) {
  const flipImage = petType.id === "pet3" || petType.id === "pet6";

  return (
    <span
      className={`pet-animal-art${large ? " pet-animal-art-large" : ""}${petType.image ? " pet-animal-art-has-image" : ""}`}
      aria-hidden="true"
    >
      <span>{petType.emoji}</span>
      {petType.image && (
        <img
          src={petType.image}
          alt=""
          draggable="false"
          className={`${imageClassName}${flipImage ? " pets-animal-image-flipped" : ""}`}
          onError={(event) => {
            event.currentTarget.parentElement?.classList.remove(
              "pet-animal-art-has-image",
            );
            event.currentTarget.remove();
          }}
        />
      )}
    </span>
  );
}

export default function Pets({
  currentUser,
  profile,
  onExit,
  onAdjustTwistScore,
  onPetFed,
}) {
  const [pets, setPets] = useState([]);
  const [loadingPets, setLoadingPets] = useState(true);
  const [loadingPetTypes, setLoadingPetTypes] = useState(true);
  const [savingPet, setSavingPet] = useState(false);
  const [deletingPetId, setDeletingPetId] = useState("");
  const [showCreatePet, setShowCreatePet] = useState(false);
  const [feedingCameraPet, setFeedingCameraPet] = useState(null);
  const [feedingPetId, setFeedingPetId] = useState("");
  const [feedingFood, setFeedingFood] = useState(null);
  const [petMenu, setPetMenu] = useState(null);
  const [renameName, setRenameName] = useState("");
  const [renamingPetId, setRenamingPetId] = useState("");
  const [petDeletionAnimation, setPetDeletionAnimation] = useState(null);
  const [petDeletionNotice, setPetDeletionNotice] = useState(null);
  const [petTypes, setPetTypes] = useState([]);
  const [selectedAnimalId, setSelectedAnimalId] = useState("");
  const [petName, setPetName] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [petSpeech, setPetSpeech] = useState(null);
  const feedingTimeoutRef = useRef(null);
  const feedingFoodUrlRef = useRef("");
  const petDeletionTimerRef = useRef(null);
  const petMenuRef = useRef(null);
  const petsRef = useRef(pets);
  petsRef.current = pets;
  const currentUserId = currentUser?.$id;
  const ownPets = pets.filter((pet) => pet.ownerId === currentUserId);
  const scoreValue = Number(profile?.twistscore);
  const currentScore =
    Number.isSafeInteger(scoreValue) && scoreValue >= 0 ? scoreValue : 0;
  const availablePetSlot = PET_PRICES.findIndex(
    (_, slot) => !ownPets.some((pet) => getPetSlot(pet) === slot),
  );
  const canCreatePet = availablePetSlot !== -1;
  const nextPetPrice = canCreatePet ? PET_PRICES[availablePetSlot] : 0;

  useEffect(() => {
    let speechTimer;
    let dismissalTimer;
    let previousPetKey = "";

    function scheduleSpeech() {
      speechTimer = window.setTimeout(
        () => {
          const availablePets = petsRef.current;
          if (!availablePets.length) {
            scheduleSpeech();
            return;
          }

          const differentPets = availablePets.filter(
            (pet) => pet.rowKey !== previousPetKey,
          );
          const candidates = differentPets.length
            ? differentPets
            : availablePets;
          const pet = candidates[Math.floor(Math.random() * candidates.length)];
          previousPetKey = pet.rowKey;
          setPetSpeech({
            petKey: pet.rowKey,
            text: getPetSpeech(pet, new Date()),
          });

          dismissalTimer = window.setTimeout(() => {
            setPetSpeech(null);
            scheduleSpeech();
          }, 5000);
        },
        18000 + Math.random() * 22000,
      );
    }

    scheduleSpeech();
    return () => {
      window.clearTimeout(speechTimer);
      window.clearTimeout(dismissalTimer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadPetTypes() {
      try {
        const foundPetTypes = await findPetTypes();
        if (cancelled) return;
        setPetTypes(foundPetTypes);
        setSelectedAnimalId(foundPetTypes[0]?.id || "");
      } catch (error) {
        console.error("Djurbilder kunde inte hämtas:", error);
        if (!cancelled) {
          setErrorMessage(
            `Djurbilder kunde inte hämtas: ${error.message || "Okänt fel"}`,
          );
        }
      } finally {
        if (!cancelled) setLoadingPetTypes(false);
      }
    }

    loadPetTypes();
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshPets = useCallback(async () => {
    async function listTablePets(tableId) {
      const rows = [];
      let cursor;

      while (true) {
        const queries = [Query.orderAsc("$createdAt"), Query.limit(500)];
        if (tableId === MESSAGES_TABLE_ID) {
          queries.unshift(
            Query.equal("conversationId", [PETS_CONVERSATION_ID]),
            Query.equal("type", ["pet"]),
          );
        }
        if (cursor) queries.push(Query.cursorAfter(cursor));

        const response = await tablesDB.listRows({
          databaseId: DATABASE_ID,
          tableId,
          queries,
        });
        rows.push(...response.rows);

        if (response.rows.length < 500) break;
        cursor = response.rows[response.rows.length - 1].$id;
      }

      return rows.map((row) => parsePetRow(row, tableId)).filter(Boolean);
    }

    const [newPets, legacyPets] = await Promise.all([
      listTablePets(PETS_TABLE_ID),
      listTablePets(MESSAGES_TABLE_ID),
    ]);
    return [...newPets, ...legacyPets];
  }, []);

  useEffect(() => {
    if (!currentUserId) return undefined;

    let cancelled = false;
    let snapshotInProgress = false;
    const queuedRows = new Map();
    setLoadingPets(true);

    const handleRowChange = (tableId, { payload, events }) => {
      if (
        tableId === MESSAGES_TABLE_ID &&
        (payload?.type !== "pet" ||
          payload.conversationId !== PETS_CONVERSATION_ID)
      )
        return;

      const rowKey = `${tableId}:${payload.$id}`;
      const deleted =
        Array.isArray(events) &&
        events.some((event) => event.endsWith(".delete"));
      if (snapshotInProgress) {
        queuedRows.set(rowKey, { payload, deleted, tableId });
        return;
      }

      if (deleted) {
        setPets((currentPets) =>
          currentPets.filter((pet) => pet.rowKey !== rowKey),
        );
        return;
      }

      const pet = parsePetRow(payload, tableId);
      if (pet) setPets((currentPets) => updatePetList(currentPets, pet));
    };
    const unsubscribePets = client.subscribe(
      `databases.${DATABASE_ID}.tables.${PETS_TABLE_ID}.rows`,
      (event) => handleRowChange(PETS_TABLE_ID, event),
    );
    const unsubscribeLegacyPets = client.subscribe(
      `databases.${DATABASE_ID}.tables.${MESSAGES_TABLE_ID}.rows`,
      (event) => handleRowChange(MESSAGES_TABLE_ID, event),
    );

    async function loadPets() {
      if (snapshotInProgress) return;
      snapshotInProgress = true;

      try {
        const loadedPets = await refreshPets();
        if (cancelled) return;

        const petsById = new Map(loadedPets.map((pet) => [pet.rowKey, pet]));
        queuedRows.forEach(({ payload, deleted, tableId }, rowKey) => {
          if (deleted) {
            petsById.delete(rowKey);
            return;
          }

          const pet = parsePetRow(payload, tableId);
          if (pet) petsById.set(pet.rowKey, pet);
        });
        setPets(sortPets([...petsById.values()]));
        setErrorMessage("");
        setLoadFailed(false);
      } catch (error) {
        console.error("Husdjur kunde inte hämtas:", error);
        if (!cancelled) {
          setLoadFailed(true);
          setErrorMessage(
            `Gården kunde inte hämtas: ${error.message || "Okänt fel"}`,
          );
        }
      } finally {
        snapshotInProgress = false;
        queuedRows.clear();
        if (!cancelled) setLoadingPets(false);
      }
    }

    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") loadPets();
    };
    window.addEventListener("focus", loadPets);
    window.addEventListener("online", loadPets);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    loadPets();

    return () => {
      cancelled = true;
      unsubscribePets();
      unsubscribeLegacyPets();
      window.removeEventListener("focus", loadPets);
      window.removeEventListener("online", loadPets);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [currentUserId, refreshPets]);

  async function retryLoadingPets() {
    setLoadingPets(true);
    setErrorMessage("");

    try {
      const loadedPets = await refreshPets();
      setPets((currentPets) =>
        sortPets(loadedPets.reduce(updatePetList, currentPets)),
      );
      setLoadFailed(false);
    } catch (error) {
      console.error("Husdjur kunde inte hämtas:", error);
      setLoadFailed(true);
      setErrorMessage(
        `Gården kunde inte hämtas: ${error.message || "Okänt fel"}`,
      );
    } finally {
      setLoadingPets(false);
    }
  }

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(new Date()), 30_000);
    const refreshClock = () => setNow(new Date());
    window.addEventListener("focus", refreshClock);
    document.addEventListener("visibilitychange", refreshClock);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshClock);
      document.removeEventListener("visibilitychange", refreshClock);
    };
  }, []);

  useEffect(
    () => () => {
      if (feedingTimeoutRef.current) {
        window.clearTimeout(feedingTimeoutRef.current);
      }
      if (petDeletionTimerRef.current) {
        window.clearTimeout(petDeletionTimerRef.current);
      }
      if (feedingFoodUrlRef.current) {
        URL.revokeObjectURL(feedingFoodUrlRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!petMenu) return undefined;

    function dismissPetMenu(event) {
      if (event.type === "keydown") {
        if (event.key === "Escape") setPetMenu(null);
        return;
      }

      const target = event.target;
      if (
        petMenuRef.current?.contains(target) ||
        (target instanceof Element && target.closest(".pets-animal-target"))
      )
        return;

      setPetMenu(null);
    }

    function closePetMenu() {
      setPetMenu(null);
    }

    document.addEventListener("pointerdown", dismissPetMenu);
    document.addEventListener("keydown", dismissPetMenu);
    window.addEventListener("resize", closePetMenu);
    return () => {
      document.removeEventListener("pointerdown", dismissPetMenu);
      document.removeEventListener("keydown", dismissPetMenu);
      window.removeEventListener("resize", closePetMenu);
    };
  }, [petMenu]);

  function openPetMenu(event, pet) {
    const targetRect = event.currentTarget.getBoundingClientRect();
    const spriteRect =
      event.currentTarget
        .querySelector(".pets-animal-sprite")
        ?.getBoundingClientRect() || targetRect;
    const menuWidth = Math.min(224, window.innerWidth - 24);
    const menuHeight = 270;
    const left = Math.min(
      Math.max(12, targetRect.left + targetRect.width / 2 - menuWidth / 2),
      window.innerWidth - menuWidth - 12,
    );
    const belowTop = targetRect.bottom + 8;
    const top = Math.min(
      Math.max(
        belowTop + menuHeight <= window.innerHeight - 12
          ? belowTop
          : targetRect.top - menuHeight - 8,
        12,
      ),
      window.innerHeight - 12,
    );

    if (petMenu?.petId === pet.rowKey) {
      setPetMenu(null);
      return;
    }

    setRenameName(pet.name);
    setPetMenu({
      petId: pet.rowKey,
      left,
      top,
      spriteRect: {
        startX: spriteRect.left,
        startY: spriteRect.top,
        width: spriteRect.width,
        height: spriteRect.height,
      },
      mode: "actions",
    });
  }

  async function createPet(event) {
    event.preventDefault();
    const name = petName.trim();
    if (
      !currentUserId ||
      !name ||
      !canCreatePet ||
      !petTypes.some((petType) => petType.id === selectedAnimalId) ||
      savingPet
    )
      return;

    setSavingPet(true);
    setErrorMessage("");
    setLoadFailed(false);

    const slot = availablePetSlot;
    const price = PET_PRICES[slot];
    const newPet = {
      ownerId: currentUserId,
      ownerName: profile?.username || currentUser.name || "En användare",
      animalId: selectedAnimalId,
      name: name.slice(0, 32),
      slot,
      paidTwistScore: price,
      fedMealKeys: [],
    };
    let charged = false;
    let refundAttempted = false;
    let refundSucceeded = false;
    let refundFailed = false;

    async function refundPurchase() {
      if (!charged || refundAttempted) return;
      charged = false;
      refundAttempted = true;
      await onAdjustTwistScore(price);
      refundSucceeded = true;
    }

    try {
      if (typeof onAdjustTwistScore !== "function") {
        throw new Error("Twist Score kunde inte uppdateras.");
      }

      const rowId = await stableId(
        slot === 0
          ? `pet:${currentUserId}`
          : `pet:${currentUserId}:${slot + 1}`,
      );
      let row;

      try {
        row = await tablesDB.getRow({
          databaseId: DATABASE_ID,
          tableId: PETS_TABLE_ID,
          rowId,
        });
      } catch (error) {
        if (error.code !== 404) throw error;

        await onAdjustTwistScore(-price);
        charged = true;

        try {
          row = await tablesDB.createRow({
            databaseId: DATABASE_ID,
            tableId: PETS_TABLE_ID,
            rowId,
            data: getStoredPet(newPet),
            permissions: [
              Permission.read(Role.users()),
              Permission.update(Role.user(currentUserId)),
              Permission.delete(Role.user(currentUserId)),
            ],
          });
        } catch (createError) {
          if (createError.code !== 409) throw createError;
          row = await tablesDB.getRow({
            databaseId: DATABASE_ID,
            tableId: PETS_TABLE_ID,
            rowId,
          });
          const concurrentPet = parsePetRow(row, PETS_TABLE_ID);
          if (
            !concurrentPet ||
            concurrentPet.ownerId !== currentUserId ||
            getPetSlot(concurrentPet) !== slot
          )
            throw createError;

          await refundPurchase();
        }
      }

      const savedPet = parsePetRow(row, PETS_TABLE_ID);
      if (
        !savedPet ||
        savedPet.ownerId !== currentUserId ||
        getPetSlot(savedPet) !== slot
      ) {
        throw new Error("Husdjursposten kunde inte verifieras.");
      }
      setPets((currentPets) => updatePetList(currentPets, savedPet));
      setPetName("");
      setShowCreatePet(false);
      if (refundAttempted) {
        setErrorMessage(
          "Husdjursslotten fanns redan. Twist Score har återförts.",
        );
      }
    } catch (error) {
      console.error("Husdjuret kunde inte skapas:", error);
      if (charged && !refundAttempted) {
        try {
          await refundPurchase();
        } catch (refundError) {
          refundFailed = true;
          console.error("Twist Score kunde inte återföras:", refundError);
        }
      }
      setErrorMessage(
        refundFailed
          ? `Husdjuret kunde inte skapas och Twist Score kunde inte återföras: ${error.message || "Okänt fel"}`
          : refundAttempted && !refundSucceeded
            ? `Husdjuret kunde inte skapas; återbetalningen kunde inte bekräftas: ${error.message || "Okänt fel"}`
            : refundSucceeded
              ? `Husdjuret kunde inte skapas. Twist Score har återförts: ${error.message || "Okänt fel"}`
              : `Husdjuret kunde inte skapas: ${error.message || "Okänt fel"}`,
      );
    } finally {
      setSavingPet(false);
    }
  }

  function trashPet(pet) {
    const price = getPetPaidScore(pet);
    if (
      pet.ownerId !== currentUserId ||
      deletingPetId ||
      !petMenu ||
      (price > 0 && typeof onAdjustTwistScore !== "function")
    )
      return;

    const petType = getPetType(pet.animalId, petTypes);
    const animationDuration = getAdminDeletionAnimationDuration();
    setDeletingPetId(pet.rowKey);
    setErrorMessage("");
    setPetMenu(null);
    setPetDeletionNotice(null);
    setPetDeletionAnimation({
      ...petMenu.spriteRect,
      label: `${petType.emoji} ${pet.name}`,
      image: petType.image || "",
    });

    petDeletionTimerRef.current = window.setTimeout(async () => {
      setPetDeletionAnimation(null);
      let refunded = false;
      let refundCompensationFailed = false;

      try {
        if (price > 0) {
          await onAdjustTwistScore(price);
          refunded = true;
        }

        try {
          await tablesDB.deleteRow({
            databaseId: DATABASE_ID,
            tableId: pet.tableId,
            rowId: pet.rowId,
          });
        } catch (deleteError) {
          if (refunded) {
            try {
              await onAdjustTwistScore(-price);
              refunded = false;
            } catch (rollbackError) {
              refundCompensationFailed = true;
              throw new Error(
                `Husdjuret kunde inte slängas (${deleteError.message || "Okänt fel"}) och återbetalningen kunde inte dras tillbaka (${rollbackError.message || "Okänt fel"}).`,
              );
            }
          }
          throw deleteError;
        }

        setPets((currentPets) =>
          currentPets.filter((currentPet) => currentPet.rowKey !== pet.rowKey),
        );
        setPetDeletionNotice({
          message:
            price > 0
              ? `${pet.name} har slängts. Du fick tillbaka ${price} Twist Score.`
              : `${pet.name} har slängts. Ingen återbetalning behövdes.`,
        });
      } catch (error) {
        console.error("Husdjuret kunde inte slängas:", error);
        setPetDeletionNotice({
          error: refundCompensationFailed
            ? `Husdjuret kunde inte slängas. Återbetalningen kan ha genomförts och kontot kunde inte justeras tillbaka: ${error.message || "Okänt fel"}`
            : refunded
              ? `Husdjuret kunde inte slängas och Twist Score återbetalades inte: ${error.message || "Okänt fel"}`
              : `Husdjuret kunde inte slängas: ${error.message || "Okänt fel"}`,
        });
      } finally {
        petDeletionTimerRef.current = null;
        setDeletingPetId("");
      }
    }, animationDuration);
  }

  async function renamePet(event, pet) {
    event.preventDefault();
    const name = renameName.trim().slice(0, 32);
    if (pet.ownerId !== currentUserId || !name || renamingPetId) return;

    if (name === pet.name) {
      setPetMenu(null);
      return;
    }

    setRenamingPetId(pet.rowKey);
    setErrorMessage("");

    const updatedPet = { ...pet, name };
    try {
      await tablesDB.updateRow({
        databaseId: DATABASE_ID,
        tableId: pet.tableId,
        rowId: pet.rowId,
        data: getPetUpdateData(pet, updatedPet),
      });
      setPets((currentPets) => updatePetList(currentPets, updatedPet));
      setPetMenu(null);
    } catch (error) {
      console.error("Husdjurets namn kunde inte ändras:", error);
      setErrorMessage(
        `Husdjurets namn kunde inte ändras: ${error.message || "Okänt fel"}`,
      );
      setPetMenu(null);
    } finally {
      setRenamingPetId("");
    }
  }

  function openFeedingCamera(pet) {
    if (
      pet.ownerId !== currentUserId ||
      !getDueMealKeys(pet, new Date()).length ||
      feedingCameraPet
    )
      return;

    setErrorMessage("");
    setPetMenu(null);
    setFeedingCameraPet(pet);
  }

  async function feedPet(pet, capture) {
    if (!capture?.blob || capture.blob.size === 0) {
      throw new Error("Ta en bild i Twist-kameran innan du matar.");
    }

    const currentTime = new Date();
    const dueMealKeys = getDueMealKeys(pet, currentTime);
    if (!dueMealKeys.length) return;

    setErrorMessage("");
    setLoadFailed(false);

    const { dateKey } = getStockholmClock(currentTime);
    const todaysFedMeals = pet.fedMealKeys.filter((key) =>
      key.startsWith(`${dateKey}-`),
    );
    const updatedPet = {
      ...pet,
      fedMealKeys: [...new Set([...todaysFedMeals, dueMealKeys[0]])],
    };
    let mealSaved = false;

    try {
      await tablesDB.updateRow({
        databaseId: DATABASE_ID,
        tableId: pet.tableId,
        rowId: pet.rowId,
        data: getPetUpdateData(pet, updatedPet),
      });
      mealSaved = true;
      setPets((currentPets) => updatePetList(currentPets, updatedPet));
      if (typeof onPetFed === "function") {
        await onPetFed(pet, dueMealKeys[0]);
      }
      if (feedingFoodUrlRef.current) {
        URL.revokeObjectURL(feedingFoodUrlRef.current);
      }
      const foodUrl = URL.createObjectURL(capture.blob);
      feedingFoodUrlRef.current = foodUrl;
      setFeedingFood({ petId: pet.rowKey, url: foodUrl });
      setFeedingPetId(pet.rowKey);
      window.clearTimeout(feedingTimeoutRef.current);
      feedingTimeoutRef.current = window.setTimeout(() => {
        setFeedingPetId("");
        setFeedingFood(null);
        URL.revokeObjectURL(foodUrl);
        if (feedingFoodUrlRef.current === foodUrl) {
          feedingFoodUrlRef.current = "";
        }
      }, 1800);
    } catch (error) {
      console.error("Husdjuret kunde inte matas:", error);
      setErrorMessage(
        mealSaved
          ? `Matningen sparades men Twist Score kunde inte delas ut: ${error.message || "Okänt fel"}`
          : `Husdjuret kunde inte matas: ${error.message || "Okänt fel"}`,
      );
      throw error;
    }
  }

  const activeMenuPet = petMenu
    ? pets.find((pet) => pet.rowKey === petMenu.petId)
    : null;
  const activeMenuIsOwner = activeMenuPet?.ownerId === currentUserId;
  const activeMenuCanFeed = Boolean(
    activeMenuIsOwner &&
    activeMenuPet &&
    getDueMealKeys(activeMenuPet, now).length,
  );

  return (
    <section className="workspace-view pets-view">
      <div
        className="pets-world"
        role="region"
        aria-label="Den gemensamma husdjursgården"
      >
        <div className="pets-sky" />
        <div className="pets-sun" aria-hidden="true" />
        <div className="pets-cloud pets-cloud-one" aria-hidden="true" />
        <div className="pets-cloud pets-cloud-two" aria-hidden="true" />
        <div className="pets-hills" aria-hidden="true" />
        <div className="pets-treeline" aria-hidden="true">
          <span className="pets-tree pets-tree-one" />
          <span className="pets-tree pets-tree-two" />
          <span className="pets-tree pets-tree-three" />
          <span className="pets-tree pets-tree-four" />
        </div>
        <div className="pets-fence pets-fence-back" aria-hidden="true" />
        <div className="pets-grass-plane" aria-hidden="true" />
        <div className="pets-fence pets-fence-front" aria-hidden="true" />
        <span className="pets-flower pets-flower-one" aria-hidden="true">
          ✿
        </span>
        <span className="pets-flower pets-flower-two" aria-hidden="true">
          ✿
        </span>
        <span className="pets-flower pets-flower-three" aria-hidden="true">
          ✿
        </span>
        <span className="pets-rock pets-rock-one" aria-hidden="true" />
        <span className="pets-rock pets-rock-two" aria-hidden="true" />

        <header className="pets-hud">
          <button
            type="button"
            className="pets-back-button"
            onClick={onExit}
            aria-label="Tillbaka"
            title="Tillbaka"
          >
            <ArrowLeft aria-hidden="true" />
          </button>
          <div className="pets-hud-title">
            <p>PLOT TWIST · DJURGÅRDEN</p>
            <h1>Husdjur</h1>
          </div>
          <div className="pets-hud-info">
            <PawPrint aria-hidden="true" />
            <span>
              {loadingPets
                ? "Hämtar gården..."
                : `${pets.length} husdjur på gården`}
            </span>
            <small>Mat kl. 08 · 13 · 15</small>
          </div>
          <button
            type="button"
            className="pets-add-button"
            onClick={() => {
              setErrorMessage("");
              setPetMenu(null);
              setShowCreatePet(true);
            }}
            disabled={loadingPets || loadFailed || !canCreatePet}
            aria-label={
              canCreatePet
                ? `Lägg till husdjur för ${nextPetPrice} Twist Score`
                : "Du har redan tre husdjur"
            }
            title={
              canCreatePet
                ? `Lägg till husdjur · ${nextPetPrice} Twist Score`
                : "Du kan ha högst tre husdjur"
            }
          >
            <Plus aria-hidden="true" />
          </button>
          {!loadingPets && !loadFailed && ownPets.length === 0 && (
            <div className="pets-first-pet-hint" aria-hidden="true">
              <span>Skapa ditt första husdjur här</span>
              <strong>↗</strong>
            </div>
          )}
        </header>

        <div className="pets-world-caption" aria-hidden="true">
          <span>En liten värld för allas djur</span>
          <i />
        </div>

        {pets.map((pet, index) => {
          const petType = getPetType(pet.animalId, petTypes);
          const dueMeals = getDueMealKeys(pet, now);
          const isOwnPet = pet.ownerId === currentUserId;
          const isFeeding = feedingPetId === pet.rowKey;
          const canFeed = isOwnPet && dueMeals.length > 0;
          const lane = index % 4;
          const left = 8 + ((index * 29) % 76);
          const top = 43 + lane * 11;
          const scale = 0.7 + lane * 0.12;

          return (
            <div
              key={pet.rowKey}
              className={[
                "pets-animal-track",
                isFeeding ? "is-feeding" : "",
                deletingPetId === pet.rowKey ? "is-being-deleted" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              style={{
                "--pet-left": `${left}%`,
                "--pet-top": `${top}%`,
                "--pet-scale": scale,
                "--pet-run-delay": `${(index % 7) * -1.7}s`,
                "--pet-run-duration": `${14 + (index % 4) * 2.5}s`,
                "--pet-layer": lane,
              }}
            >
              <div
                className="pets-animal-target"
                role="button"
                tabIndex={0}
                aria-haspopup="menu"
                aria-expanded={petMenu?.petId === pet.rowKey}
                aria-label={`${isOwnPet ? "Hantera" : "Visa"} ${pet.name}, skapat av ${pet.ownerName || "en användare"}`}
                title={`${pet.name} · skapat av ${pet.ownerName || "en användare"}`}
                onClick={(event) => openPetMenu(event, pet)}
                onKeyDown={(event) => {
                  if (!["Enter", " "].includes(event.key)) return;
                  event.preventDefault();
                  openPetMenu(event, pet);
                }}
              >
                {petSpeech?.petKey === pet.rowKey && (
                  <span className="pets-animal-speech" role="status">
                    {petSpeech.text}
                  </span>
                )}
                <span className="pets-animal-shadow" aria-hidden="true" />
                <span className="pets-animal-sprite">
                  <PetImage
                    petType={petType}
                    large
                    imageClassName="pets-animal-image"
                  />
                  {isFeeding && feedingFood?.petId === pet.rowKey && (
                    <img
                      className="pets-twist-bite"
                      src={feedingFood.url}
                      alt=""
                      aria-hidden="true"
                    />
                  )}
                </span>
                <span className="pets-animal-tooltip">
                  <strong>{pet.name}</strong>
                  <span>Skapat av {pet.ownerName || "en användare"}</span>
                  {canFeed && <em>Öppna Twist-kameran för att mata</em>}
                  {isOwnPet && !dueMeals.length && (
                    <em>{getNextMealLabel(now)}</em>
                  )}
                </span>
              </div>
            </div>
          );
        })}

        {petMenu &&
          activeMenuPet &&
          createPortal(
            <div
              ref={petMenuRef}
              className="pets-action-menu"
              style={{ left: petMenu.left, top: petMenu.top }}
              role="menu"
              aria-label={`Åtgärder för ${activeMenuPet.name}`}
            >
              <header>
                <div>
                  <strong>{activeMenuPet.name}</strong>
                  <small>
                    Skapat av {activeMenuPet.ownerName || "en användare"}
                  </small>
                </div>
                <button
                  type="button"
                  className="pets-menu-close"
                  onClick={() => setPetMenu(null)}
                  aria-label="Stäng menyn"
                  autoFocus={!activeMenuCanFeed && petMenu.mode === "actions"}
                >
                  <X aria-hidden="true" />
                </button>
              </header>
              {petMenu.mode === "rename" && activeMenuIsOwner ? (
                <form
                  className="pets-rename-form"
                  onSubmit={(event) => renamePet(event, activeMenuPet)}
                >
                  <label htmlFor="pets-rename-name">Nytt namn</label>
                  <input
                    id="pets-rename-name"
                    type="text"
                    value={renameName}
                    onChange={(event) =>
                      setRenameName(event.target.value.slice(0, 32))
                    }
                    maxLength={32}
                    autoComplete="off"
                    autoFocus
                    required
                  />
                  <div>
                    <button
                      type="button"
                      onClick={() =>
                        setPetMenu({ ...petMenu, mode: "actions" })
                      }
                      disabled={Boolean(renamingPetId)}
                    >
                      Avbryt
                    </button>
                    <button
                      type="submit"
                      disabled={
                        Boolean(renamingPetId) ||
                        !renameName.trim() ||
                        renameName.trim() === activeMenuPet.name
                      }
                    >
                      <Check aria-hidden="true" />
                      Spara
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="pets-action-item"
                    onClick={() => openFeedingCamera(activeMenuPet)}
                    disabled={!activeMenuCanFeed || Boolean(deletingPetId)}
                    autoFocus={activeMenuCanFeed && petMenu.mode === "actions"}
                  >
                    <Utensils aria-hidden="true" />
                    <span>
                      <strong>Mata</strong>
                      <small>
                        {activeMenuIsOwner
                          ? activeMenuCanFeed
                            ? "Öppna kameran"
                            : getNextMealLabel(now)
                          : "Bara ägaren kan mata"}
                      </small>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="pets-action-item pets-action-trash"
                    onClick={() => trashPet(activeMenuPet)}
                    disabled={
                      !activeMenuIsOwner ||
                      Boolean(deletingPetId) ||
                      (getPetPaidScore(activeMenuPet) > 0 &&
                        typeof onAdjustTwistScore !== "function")
                    }
                  >
                    <Trash2 aria-hidden="true" />
                    <span>
                      <strong>Släng</strong>
                      <small>
                        {activeMenuIsOwner
                          ? getPetPaidScore(activeMenuPet) > 0
                            ? `Få tillbaka ${getPetPaidScore(activeMenuPet)} Twist Score`
                            : "Inget köp att återbetala"
                          : "Bara ägaren kan slänga"}
                      </small>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="pets-action-item"
                    onClick={() => {
                      setRenameName(activeMenuPet.name);
                      setPetMenu({ ...petMenu, mode: "rename" });
                    }}
                    disabled={
                      !activeMenuIsOwner ||
                      Boolean(renamingPetId) ||
                      Boolean(deletingPetId)
                    }
                  >
                    <Pencil aria-hidden="true" />
                    <span>
                      <strong>Byt namn</strong>
                      <small>
                        {activeMenuIsOwner
                          ? "Ändra husdjurets namn"
                          : "Bara ägaren kan byta namn"}
                      </small>
                    </span>
                  </button>
                </>
              )}
            </div>,
            document.body,
          )}

        {showCreatePet && !loadingPets && !loadFailed && canCreatePet && (
          <div className="pets-create-overlay">
            <form className="pets-create-card" onSubmit={createPet}>
              <button
                type="button"
                className="pets-create-close"
                onClick={() => setShowCreatePet(false)}
                aria-label="Stäng"
                title="Stäng"
              >
                <X aria-hidden="true" />
              </button>
              <span className="pets-create-paw" aria-hidden="true">
                🐾
              </span>
              <div>
                <h2>Skaffa ett husdjur</h2>
                <p>Välj ett djur och ge det ett namn.</p>
              </div>
              <fieldset className="pets-animal-options">
                <legend>Välj ett djur</legend>
                {loadingPetTypes ? (
                  <p className="pets-image-status" role="status">
                    Hämtar djurbilder...
                  </p>
                ) : petTypes.length ? (
                  petTypes.map((petType) => (
                    <button
                      type="button"
                      key={petType.id}
                      className={`pets-animal-option ${
                        selectedAnimalId === petType.id ? "is-selected" : ""
                      }`}
                      onClick={() => setSelectedAnimalId(petType.id)}
                      aria-pressed={selectedAnimalId === petType.id}
                    >
                      <PetImage petType={petType} />
                      <span>{petType.name}</span>
                    </button>
                  ))
                ) : (
                  <p className="pets-image-status" role="alert">
                    Inga bilder hittades. Lägg till `pet1.png` i `public/pets`.
                  </p>
                )}
              </fieldset>
              <label className="pets-name-label" htmlFor="pet-name">
                Namn
                <input
                  id="pet-name"
                  type="text"
                  value={petName}
                  onChange={(event) =>
                    setPetName(event.target.value.slice(0, 32))
                  }
                  maxLength={32}
                  autoComplete="off"
                  placeholder="Skriv ett namn"
                  required
                />
              </label>
              <p className="pets-purchase-price">
                Kostar {nextPetPrice} Twist Score. Du har {currentScore} Twist
                Score.
              </p>
              {currentScore < nextPetPrice && (
                <p className="pets-score-warning" role="status">
                  Du behöver {nextPetPrice - currentScore} Twist Score till.
                </p>
              )}
              <button
                type="submit"
                className="pets-primary-button"
                disabled={
                  savingPet ||
                  loadingPetTypes ||
                  !selectedAnimalId ||
                  !petName.trim() ||
                  currentScore < nextPetPrice
                }
              >
                {savingPet
                  ? "Köper..."
                  : `Köp husdjur · ${nextPetPrice} Twist Score`}
              </button>
            </form>
          </div>
        )}

        {errorMessage && (
          <div className="pets-error" role="alert">
            <span>{errorMessage}</span>
            {loadFailed && (
              <button type="button" onClick={retryLoadingPets}>
                Försök igen
              </button>
            )}
          </div>
        )}

        {feedingCameraPet && (
          <div className="pets-camera-overlay">
            <Camera
              currentUser={currentUser}
              captureOnly
              onCaptureOnly={(capture) => feedPet(feedingCameraPet, capture)}
              onClose={() => setFeedingCameraPet(null)}
            />
          </div>
        )}
        <AdminDeletionEffects
          animation={petDeletionAnimation}
          notice={petDeletionNotice}
          onDismiss={() => setPetDeletionNotice(null)}
        />
      </div>
    </section>
  );
}
