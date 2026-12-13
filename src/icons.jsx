const P = (props) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" {...props} />
);
export const IconSparkle = (p) => <P {...p}><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M19 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" /></P>;
export const IconHanger = (p) => <P {...p}><path d="M12 7.5a2 2 0 1 1 2-2c0 1-1 1.4-2 2.2V9" /><path d="M12 9l9 6.5c.8.6.4 1.5-.5 1.5h-17c-.9 0-1.3-.9-.5-1.5z" /></P>;
export const IconHeart = ({ filled, ...p }) => <P fill={filled ? 'currentColor' : 'none'} {...p}><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /></P>;
export const IconSettings = (p) => <P {...p}><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></P>;
export const IconPlus = (p) => <P stroke-width="2" {...p}><path d="M12 5v14M5 12h14" /></P>;
export const IconBack = (p) => <P stroke-width="2" {...p}><path d="M15 5l-7 7 7 7" /></P>;
export const IconRefresh = (p) => <P stroke-width="1.8" {...p}><path d="M20 11a8 8 0 0 0-14.5-4.5L4 8" /><path d="M4 3v5h5" /><path d="M4 13a8 8 0 0 0 14.5 4.5L20 16" /><path d="M20 21v-5h-5" /></P>;
export const IconLock = ({ open, ...p }) => <P stroke-width="1.8" {...p}><rect x="5" y="11" width="14" height="9" rx="2" /><path d={open ? 'M8 11V8a4 4 0 0 1 7.5-2' : 'M8 11V8a4 4 0 0 1 8 0v3'} /></P>;
export const IconCheck = (p) => <P stroke-width="2" {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></P>;
export const IconTrash = (p) => <P {...p}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></P>;
export const IconX = (p) => <P stroke-width="2" {...p}><path d="M6 6l12 12M18 6L6 18" /></P>;
export const IconCamera = (p) => <P {...p}><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></P>;
export const IconGlass = (p) => <P {...p}><path d="M7 3h10l-1 7a4 4 0 0 1-8 0z" /><path d="M12 14v6M8.5 20.5h7" /></P>;
export const IconBriefcase = (p) => <P {...p}><rect x="3.5" y="7.5" width="17" height="12" rx="2" /><path d="M9 7.5V5.5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5.5v2M3.5 12.5h17" /></P>;
export const IconGem = (p) => <P {...p}><path d="M6.5 4h11l3.5 5-9 11L3 9z" /><path d="M3 9h18M9.5 4L12 9l2.5-5M12 20L9 9M12 20l3-11" /></P>;
export const IconFlip = (p) => <P {...p}><path d="M12 3v18" stroke-dasharray="2 2.5" /><path d="M8 7L3.5 12 8 17z" /><path d="M16 7l4.5 5-4.5 5" /></P>;
