import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addressPrefix,
  formatIpv4,
  formatSubnet,
  formatWarning,
  inSubnet,
  parseIpv4,
  parseSubnetMask,
  subnetOf,
} from './ipv4.ts';

describe('parseIpv4', () => {
  it('reads four decimal octets, and nothing else', () => {
    expect(parseIpv4('192.168.1.10')).toBe(0xc0a8010a);
    expect(parseIpv4(' 0.0.0.0 ')).toBe(0);
    expect(parseIpv4('255.255.255.255')).toBe(2 ** 32 - 1);
    for (const bad of [
      '192.168.1.',
      '192.168.1',
      '256.1.1.1',
      '01.1.1.1',
      '1.1.1.1.1',
      'a.b.c.d',
      '',
    ]) {
      expect(parseIpv4(bad), bad).toBeUndefined();
    }
  });

  it('round-trips with formatIpv4', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 32 - 1 }), (address) => {
        expect(parseIpv4(formatIpv4(address))).toBe(address);
      }),
    );
  });
});

describe('parseSubnetMask', () => {
  it('gives the prefix length of a contiguous mask only', () => {
    expect(parseSubnetMask('255.255.255.0')).toBe(24);
    expect(parseSubnetMask('255.255.240.0')).toBe(20);
    expect(parseSubnetMask('255.255.255.255')).toBe(32);
    expect(parseSubnetMask('0.0.0.0')).toBe(0);
    expect(parseSubnetMask('255.0.255.0')).toBeUndefined();
    expect(parseSubnetMask('24')).toBeUndefined();
  });
});

describe('subnets', () => {
  it("come from the gateway and the mask, and hold the gateway's neighbours", () => {
    const subnet = subnetOf('192.168.1.1', '255.255.255.0');
    expect(subnet && formatSubnet(subnet)).toBe('192.168.1.0/24');
    if (subnet === undefined) return;
    expect(inSubnet(0xc0a801fe, subnet)).toBe(true);
    expect(inSubnet(0xc0a80201, subnet)).toBe(false);
    expect(subnetOf('192.168.1.1', '255.0.255.0')).toBeUndefined();
    expect(subnetOf('', '255.255.255.0')).toBeUndefined();
  });

  it('give the whole octets the mask fixes as the starting text of an address', () => {
    const prefix = (gateway: string, mask: string) => {
      const subnet = subnetOf(gateway, mask);
      return subnet && addressPrefix(subnet);
    };
    expect(prefix('192.168.1.1', '255.255.255.0')).toBe('192.168.1.');
    expect(prefix('172.16.5.1', '255.255.240.0')).toBe('172.16.');
    expect(prefix('10.1.2.3', '255.0.0.0')).toBe('10.');
    expect(prefix('10.1.2.3', '128.0.0.0')).toBe('');
  });
});

describe('formatWarning', () => {
  it('flags text that is not an address or a mask, and leaves blanks alone', () => {
    expect(formatWarning('ipv4', '192.168.1.')).toBe('Not a valid IPv4 address');
    expect(formatWarning('ipv4', '192.168.1.5')).toBeUndefined();
    expect(formatWarning('subnetMask', '255.0.255.0')).toBe('Not a valid subnet mask');
    expect(formatWarning('subnetMask', '255.255.0.0')).toBeUndefined();
    expect(formatWarning('ipv4', '  ')).toBeUndefined();
  });
});
