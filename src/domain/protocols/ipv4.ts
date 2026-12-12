/**
 * IPv4 addresses and subnet masks held as free text (G1): parsing, format checks, subnets and the
 * starting text of a new IP address. Pure; protocols name which fields hold what.
 *
 * @packageDocumentation
 */
import type { TextFormat } from '../fields/field-definition.ts';

/** `text` as a 32-bit IPv4 address (four decimal octets, 0–255, no leading zeros), or undefined. */
export function parseIpv4(text: string): number | undefined {
  const parts = text.trim().split('.');
  if (parts.length !== 4) return undefined;
  let address = 0;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return undefined;
    const octet = Number(part);
    if (octet > 255) return undefined;
    address = address * 256 + octet;
  }
  return address;
}

/** The prefix length of a subnet mask (`255.255.255.0` → 24), or undefined if it is not one. */
export function parseSubnetMask(text: string): number | undefined {
  const mask = parseIpv4(text);
  if (mask === undefined) return undefined;
  const bits = mask.toString(2).padStart(32, '0');
  if (!/^1*0*$/.test(bits)) return undefined;
  const zero = bits.indexOf('0');
  return zero === -1 ? 32 : zero;
}

/** A subnet: its first address and prefix length. */
export interface Subnet {
  readonly base: number;
  readonly prefix: number;
}

/** The subnet of `gateway` under `mask` (DECISIONS › Subnet base), when both are valid. */
export function subnetOf(gateway: string, mask: string): Subnet | undefined {
  const address = parseIpv4(gateway);
  const prefix = parseSubnetMask(mask);
  if (address === undefined || prefix === undefined) return undefined;
  return { base: address - (address % 2 ** (32 - prefix)), prefix };
}

/** Whether `address` lies in `subnet`. */
export function inSubnet(address: number, { base, prefix }: Subnet): boolean {
  return address >= base && address < base + 2 ** (32 - prefix);
}

/** `address` as dotted text. */
export function formatIpv4(address: number): string {
  return [24, 16, 8, 0].map((shift) => String(Math.floor(address / 2 ** shift) % 256)).join('.');
}

/** A subnet as `192.168.1.0/24`. */
export function formatSubnet({ base, prefix }: Subnet): string {
  return `${formatIpv4(base)}/${String(prefix)}`;
}

/**
 * The starting text of an address in `subnet`: the octets the mask fixes whole, each followed by a
 * dot (`192.168.1.` for a /24, `172.16.` for a /20). Empty when the mask fixes no whole octet.
 */
export function addressPrefix({ base, prefix }: Subnet): string {
  const whole = Math.floor(prefix / 8);
  return formatIpv4(base)
    .split('.')
    .slice(0, whole)
    .map((octet) => `${octet}.`)
    .join('');
}

/**
 * Why `text` does not have `format`, or undefined when it does. Blank text is not checked: a
 * missing value is completion's business. Never an error (DECISIONS › IP format).
 */
export function formatWarning(format: TextFormat, text: string): string | undefined {
  if (text.trim() === '') return undefined;
  switch (format) {
    case 'ipv4':
      return parseIpv4(text) === undefined ? 'Not a valid IPv4 address' : undefined;
    case 'subnetMask':
      return parseSubnetMask(text) === undefined ? 'Not a valid subnet mask' : undefined;
  }
}
