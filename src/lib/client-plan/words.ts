// The words around a client's plan, in the language the team chose for them.
// What the team wrote (the goal, the themes, the copy) stays as it was written.

import type { ClientLanguage, ClientState } from "../../../supabase/functions/_shared/social-client.ts";
import type { PlanFormat, Span } from "../../../supabase/functions/_shared/social-plan-rules.ts";

const en = {
  title: "Content plan",
  tabs: { plan: "Plan", calendar: "Calendar", copy: "Copy", instagram: "Instagram" },
  views: "Views", month: "Month", goal: "Our goal",
  states: { published: "Published", scheduled: "Scheduled", approved: "Approved" } as Record<ClientState, string>,
  formats: { reel: "Reel or video", carousel: "Carousel", image: "Photo", text: "Text" } as Record<PlanFormat, string>,
  posts: (count: number) => (count === 1 ? "1 post" : `${count} posts`),
  empty: "Nothing to show for this month yet. Approved posts appear here.",
  copyLater: "The copy of this post arrives with the next update of the plan.",
  noText: "This post has no text.",
  noTime: "Time to be set",
  tags: "Tags", seePost: "See the post", seePostOn: (network: string) => `See the post on ${network}`,
  times: (zone: string) => `Times are in ${zone}.`,
  updated: (date: string) => `Plan updated ${date}`,
  preparedBy: "Prepared by",
  download: "Download PDF", downloading: "Preparing the PDF", downloadError: "The PDF could not be made. Try again.",
  previous: "Previous picture", next: "Next picture", picture: (at: number, of: number) => `Picture ${at} of ${of}`, and: "and",
  password: { title: "This plan is private", text: "Enter the password you were given.", label: "Password", open: "Open the plan", wrong: "That password is not right. Check it and try again.", wait: "Too many tries. Wait 15 minutes and try again." },
  gone: { title: "This link is not active", text: "It may have been turned off or replaced. Ask your agency for the current one." },
  failed: { title: "The plan could not be loaded", text: "Check your connection and try again.", again: "Try again" },
  loading: "Loading the plan",
  grid: { planned: "The posts with a date go out next. Below them is your profile today.", offline: "Instagram could not be read just now, so only the posts made with us are here.", loading: "Loading your Instagram", posts: "posts", followers: "followers", following: "following", empty: "Nothing on this grid yet." },
};
export type Words = typeof en;

const es: Words = {
  title: "Plan de contenido",
  tabs: { plan: "Plan", calendar: "Calendario", copy: "Textos", instagram: "Instagram" },
  views: "Vistas", month: "Mes", goal: "Nuestro objetivo",
  states: { published: "Publicado", scheduled: "Programado", approved: "Aprobado" },
  formats: { reel: "Reel o video", carousel: "Carrusel", image: "Foto", text: "Texto" },
  posts: (count) => (count === 1 ? "1 publicación" : `${count} publicaciones`),
  empty: "Todavía no hay nada para mostrar en este mes. Aquí aparecen las publicaciones aprobadas.",
  copyLater: "El texto de esta publicación llega con la próxima actualización del plan.",
  noText: "Esta publicación no lleva texto.",
  noTime: "Hora por definir",
  tags: "Etiquetas", seePost: "Ver la publicación", seePostOn: (network) => `Ver la publicación en ${network}`,
  times: (zone) => `Horario: ${zone}.`,
  updated: (date) => `Plan actualizado el ${date}`,
  preparedBy: "Preparado por",
  download: "Descargar PDF", downloading: "Preparando el PDF", downloadError: "No se pudo crear el PDF. Inténtalo de nuevo.",
  previous: "Imagen anterior", next: "Imagen siguiente", picture: (at, of) => `Imagen ${at} de ${of}`, and: "y",
  password: { title: "Este plan es privado", text: "Escribe la contraseña que te dieron.", label: "Contraseña", open: "Abrir el plan", wrong: "Esa contraseña no es correcta. Revísala e inténtalo de nuevo.", wait: "Demasiados intentos. Espera 15 minutos e inténtalo de nuevo." },
  gone: { title: "Este enlace no está activo", text: "Puede que se haya desactivado o reemplazado. Pide el enlace actual a tu agencia." },
  failed: { title: "No se pudo cargar el plan", text: "Revisa tu conexión e inténtalo de nuevo.", again: "Intentar de nuevo" },
  loading: "Cargando el plan",
  grid: { planned: "Las publicaciones con fecha son las próximas en salir. Debajo está tu perfil como se ve hoy.", offline: "No se pudo leer Instagram en este momento, así que solo aparecen las publicaciones hechas con nosotros.", loading: "Cargando tu Instagram", posts: "publicaciones", followers: "seguidores", following: "seguidos", empty: "Todavía no hay nada en este perfil." },
};
export const WORDS: Record<ClientLanguage, Words> = { en, es };

const LOCALE: Record<ClientLanguage, string> = { en: "en-US", es: "es-US" };
const tidy = (text: string) => text.replace(/[\u202f\u00a0]/g, " ");
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const date = (day: string, language: ClientLanguage, options: Intl.DateTimeFormatOptions) => tidy(new Date(`${day}T00:00:00Z`).toLocaleDateString(LOCALE[language], { ...options, timeZone: "UTC" }));

/** "January 2027", "Enero de 2027" */
export const monthName = (month: string, language: ClientLanguage) => capital(date(`${month}-01`, language, { month: "long", year: "numeric" }));
/** "Monday, January 4", "Lunes, 4 de enero" */
export const dayName = (day: string, language: ClientLanguage) => capital(date(day, language, { weekday: "long", month: "long", day: "numeric" }));
/** "Mon, Jan 4", "Lun, 4 de ene" */
export const dayBrief = (day: string, language: ClientLanguage) => capital(date(day, language, { weekday: "short", month: "short", day: "numeric" }));
/** "Mon", "Lun", from Monday on. */
export const weekdays = (language: ClientLanguage) => Array.from({ length: 7 }, (_, index) => capital(date(`2024-01-0${index + 1}`, language, { weekday: "short" })));
/** "7:30 PM", "7:30 p.m." */
export const timeName = (at: string, language: ClientLanguage) => tidy(new Date(`2024-01-01T${at}:00Z`).toLocaleTimeString(LOCALE[language], { hour: "numeric", minute: "2-digit", timeZone: "UTC" }));
/** "Jan 4 to 10", "4 al 10 de enero". With the year for a goal. */
export function spanName({ starts_on, ends_on }: Span, language: ClientLanguage, year = false) {
  const last: Intl.DateTimeFormatOptions = { month: language === "en" ? "short" : "long", day: "numeric", ...(year && { year: "numeric" }) };
  const first: Intl.DateTimeFormatOptions = { ...last, year: year && starts_on.slice(0, 4) !== ends_on.slice(0, 4) ? "numeric" : undefined };
  if (starts_on === ends_on) return date(ends_on, language, last);
  if (starts_on.slice(0, 7) !== ends_on.slice(0, 7) || (year && language === "en")) return `${date(starts_on, language, first)} ${language === "en" ? "to" : "al"} ${date(ends_on, language, last)}`;
  return language === "en" ? `${date(starts_on, language, first)} to ${Number(ends_on.slice(8))}` : `${Number(starts_on.slice(8))} al ${date(ends_on, language, last)}`;
}
/** When the plan was last sent, on the reader's own clock. */
export const updatedName = (iso: string, language: ClientLanguage) => tidy(new Date(iso).toLocaleDateString(LOCALE[language], { month: "long", day: "numeric", year: "numeric" }));
/** "Central Time", "hora central" */
export const zoneName = (timeZone: string, language: ClientLanguage) => new Intl.DateTimeFormat(LOCALE[language], { timeZone, timeZoneName: "longGeneric" }).formatToParts(new Date()).find((part) => part.type === "timeZoneName")?.value ?? timeZone;
/** "Instagram, Facebook and YouTube" */
export const listNames = (names: string[], words: Words) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${words.and} ${names[names.length - 1]}`);
