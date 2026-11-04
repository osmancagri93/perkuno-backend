function asenkronRota(islem) {
  return (istek, yanit, devam) => Promise.resolve(islem(istek, yanit, devam)).catch(devam);
}

module.exports = { asenkronRota };
