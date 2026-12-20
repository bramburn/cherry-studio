const { signAsync } = require('@electron/osx-sign')

function createOptionsForFile(appPath, originalOptionsForFile) {
  return (filePath) => originalOptionsForFile?.(filePath)
}

async function signMacApp(configuration, signer = signAsync) {
  await signer({
    ...configuration,
    optionsForFile: createOptionsForFile(configuration.app, configuration.optionsForFile)
  })
}

exports.createOptionsForFile = createOptionsForFile
exports.signMacApp = signMacApp
exports.default = async function (configuration) {
  await signMacApp(configuration)
}
