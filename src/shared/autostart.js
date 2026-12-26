/** What a Linux desktop reads to start Yggdrasil with the computer. */
export const startEntry = (exec) => `[Desktop Entry]\nType=Application\nName=Yggdrasil\nExec="${exec.replace(/(["$`\\])/g, '\\$1').replaceAll('%', '%%')}" --quiet\nX-GNOME-Autostart-enabled=true\n`;
