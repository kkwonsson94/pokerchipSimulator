var CLOUD_ENV = "cloud1-d7goaf31af6f09ed";

function callFunction(options) {
  options.config = {
    env: CLOUD_ENV,
  };
  return wx.cloud.callFunction(options);
}

function database() {
  return Promise.resolve(wx.cloud.database({
    env: CLOUD_ENV,
  }));
}

module.exports = {
  CLOUD_ENV,
  callFunction,
  database,
};
