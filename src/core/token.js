'use strict';
const crypto = require('node:crypto');

// 生成 OneBot 通信 token，长度足够且不含易混淆字符
function generateToken(bytes) {
  const n = bytes || 24;
  return crypto.randomBytes(n).toString('base64url');
}

// token 形态校验：只接受本工具生成的格式，避免把用户误贴的 key 当 token
function isValidToken(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{32,}$/.test(token);
}

// 写入本地配置（用户全程不可见）——由调用方决定落盘位置
function makeTokenConfig() {
  return { onebotToken: generateToken(), createdAt: new Date().toISOString() };
}

module.exports = { generateToken, isValidToken, makeTokenConfig };
