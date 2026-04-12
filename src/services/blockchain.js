const { ethers } = require('ethers');
const logger = require('../logger');
const { withRetry } = require('../utils/retry');

const CTF_ADDRESS = '0x4D97DCd97eC945f40cF65F87097ACe5EA0476045';
const ERC1155_ABI = [
  'function balanceOf(address account, uint256 id) view returns (uint256)',
];

let provider;

function getProvider() {
  if (!provider) {
    const apiKey = process.env.ALCHEMY_API_KEY;
    if (!apiKey) throw new Error('ALCHEMY_API_KEY not set');
    provider = new ethers.JsonRpcProvider(
      `https://polygon-mainnet.g.alchemy.com/v2/${apiKey}`
    );
  }
  return provider;
}

async function getWalletBalance(address) {
  return withRetry(async () => {
    const balance = await getProvider().getBalance(address);
    const matic = ethers.formatEther(balance);
    logger.debug(`Wallet ${address} MATIC balance: ${matic}`);
    return matic;
  }, { retries: 3, delay: 1000, label: `getWalletBalance(${address})` });
}

async function getPositionBalance(address, tokenId) {
  return withRetry(async () => {
    const contract = new ethers.Contract(CTF_ADDRESS, ERC1155_ABI, getProvider());
    const balance = await contract.balanceOf(address, tokenId);
    return balance.toString();
  }, { retries: 3, delay: 1000, label: `getPositionBalance(${address}, ${tokenId})` });
}

module.exports = { getProvider, getWalletBalance, getPositionBalance };
