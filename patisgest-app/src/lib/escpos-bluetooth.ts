/** Adaptateur BLE commun aux tickets caisse et cuisine. Chrome/Android, contexte HTTPS.
 * Les imprimantes Bluetooth Classic/SPP ne sont PAS des périphériques Web Bluetooth.
 */
import { logIgnoredError } from "./safe-error";
type BleCharacteristic = { properties: { write?: boolean; writeWithoutResponse?: boolean }; writeValueWithResponse?: (data: BufferSource) => Promise<void>; writeValueWithoutResponse?: (data: BufferSource) => Promise<void>; writeValue?: (data: BufferSource) => Promise<void> };
type BleService = { getCharacteristics: () => Promise<BleCharacteristic[]> };
type BleServer = { connected: boolean; connect: () => Promise<BleServer>; getPrimaryService: (service: string | number) => Promise<BleService>; disconnect: () => void };
type BleDevice = { name?: string; gatt?: BleServer };
type BluetoothNavigator = Navigator & { bluetooth?: { requestDevice: (options: { acceptAllDevices: true; optionalServices: (string | number)[] }) => Promise<BleDevice> } };
const SERVICES = [0xffe0, 0xff00, 0x18f0, "0000ae30-0000-1000-8000-00805f9b34fb"];
let selected: BleDevice | null = null;
let printing = false;
/** Encode un tampon ESC/POS binaire en base64 compatible schéma RawBT (`rawbt:base64,...`) pour Xprinter Bluetooth Classic SPP/USB sur Android. */
export function buildRawBtPrintHref(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  const b64 = typeof btoa === "function"
    ? btoa(binary)
    : Buffer.from(bytes).toString("base64");
  return `rawbt:base64,${b64}`;
}

export function supportsBlePrinting(): boolean {
  return typeof navigator !== "undefined" && Boolean((navigator as BluetoothNavigator).bluetooth) && window.isSecureContext;
}
export async function printEscPosBluetooth(bytes: Uint8Array): Promise<string> {
  if (!supportsBlePrinting()) throw new Error("Web Bluetooth BLE indisponible. Utilisez Chrome Android/ordinateur en HTTPS, ou « Imprimer » du navigateur.");
  if (printing) throw new Error("Une impression est déjà en cours.");
  printing = true;
  let sent = 0;
  try {
    const bluetooth = (navigator as BluetoothNavigator).bluetooth!;
    // Le sélecteur reste dans le geste utilisateur (pas d'await avant requestDevice).
    selected = selected?.gatt?.connected ? selected : await bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
    if (!selected.gatt) throw new Error("Ce périphérique n’expose pas de service BLE GATT.");
    const server = selected.gatt.connected ? selected.gatt : await selected.gatt.connect();
    let characteristic: BleCharacteristic | undefined;
    for (const uuid of SERVICES) {
      try { characteristic = (await (await server.getPrimaryService(uuid)).getCharacteristics()).find(c => c.properties.write || c.properties.writeWithoutResponse); } catch (ignoredErr) { /* autre profil ESC/POS */ logIgnoredError("escpos-bluetooth", ignoredErr); }
      if (characteristic) break;
    }
    if (!characteristic) throw new Error("Profil d’impression BLE non reconnu. Utilisez le pilote système / navigateur (Bluetooth Classic non pris en charge).");
    for (let offset = 0; offset < bytes.length; offset += 20) {
      const chunk = new Uint8Array(bytes.slice(offset, offset + 20));
      if (characteristic.properties.write && characteristic.writeValueWithResponse) await characteristic.writeValueWithResponse(chunk);
      else if (characteristic.writeValueWithoutResponse) await characteristic.writeValueWithoutResponse(chunk);
      else if (characteristic.writeValue) await characteristic.writeValue(chunk);
      else throw new Error("Caractéristique BLE non inscriptible.");
      sent += chunk.length;
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    return `Ticket transmis à ${selected.name || "l’imprimante BLE"}. Vérifiez la sortie papier.`;
  } catch (e) {
    const message = e instanceof Error ? e.message : "Connexion à l’imprimante impossible.";
    throw new Error(`${message}${sent ? " Une partie du ticket a pu être imprimée : vérifiez avant de relancer." : ""}`);
  } finally { printing = false; }
}
