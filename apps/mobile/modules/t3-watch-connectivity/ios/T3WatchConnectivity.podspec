Pod::Spec.new do |s|
  s.name = 'T3WatchConnectivity'
  s.version = '1.0.0'
  s.summary = 'Carries Needs you between the Tare3 iPhone app and its Apple Watch app.'
  s.author = 'Tare3'
  s.homepage = 'https://github.com/PrenSJ2/Tare3'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.frameworks = 'WatchConnectivity'
end
