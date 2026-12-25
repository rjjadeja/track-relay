import { BlockList, isIP } from 'node:net';

const BLOCKED_IPV4 = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
];
const PUBLIC_IPV6 = '2000::/3';
const BLOCKED_IPV6 = ['2001::/23', '2001:db8::/32', '2002::/16'];

const blockedIpv4 = blockList(BLOCKED_IPV4, 'ipv4');
const publicIpv6 = blockList([PUBLIC_IPV6], 'ipv6');
const blockedIpv6 = blockList(BLOCKED_IPV6, 'ipv6');

/** True when the address is public. Text that is not an address is not public. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blockedIpv4.check(address, 'ipv4');
  if (family !== 6 || address.includes('%')) return false;
  const embedded = embeddedIpv4(address);
  if (embedded) return isPublicAddress(embedded);
  return publicIpv6.check(address, 'ipv6') && !blockedIpv6.check(address, 'ipv6');
}

/** The IPv4 address inside a mapped (`::ffff:0:0/96`) or NAT64 (`64:ff9b::/96`) address. */
function embeddedIpv4(address: string): string | undefined {
  // The URL parser gives the shortest form, where the last two groups hold the IPv4 address.
  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const match = /^(?:::ffff|64:ff9b:):(?:([0-9a-f]{1,4}):)?([0-9a-f]{1,4})$/.exec(canonical);
  if (!match)
    return canonical === '64:ff9b::' || canonical === '::ffff:0:0' ? '0.0.0.0' : undefined;
  const value = parseInt(match[1] ?? '0', 16) * 65_536 + parseInt(match[2]!, 16);
  return [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join('.');
}

function blockList(ranges: string[], family: 'ipv4' | 'ipv6'): BlockList {
  const list = new BlockList();
  for (const range of ranges) {
    const [network, prefix] = range.split('/');
    list.addSubnet(network!, Number(prefix), family);
  }
  return list;
}
