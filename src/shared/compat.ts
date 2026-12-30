// L'app s'obre des de la còpia desada al mòbil i s'actualitza sola en segon pla: durant uns segons (o fins que
// torni a tenir xarxa) una versió antiga pot parlar amb l'API nova. L'API ha d'entendre, com a mínim, la versió
// anterior. Si algun dia un canvi no ho permet: apuja API_VERSION i API_MIN alhora, i la versió antiga rebrà un
// 426, no farà res i s'actualitzarà.
export const API_VERSION = 1;
export const API_MIN = 1;
