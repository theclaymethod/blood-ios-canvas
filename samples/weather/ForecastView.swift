import SwiftUI

struct ForecastView: View {
    let city: String
    let useCelsius: Bool

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                if city == "Tokyo" {
                    VStack(spacing: 8) {
                        Image(systemName: "cloud.rain.fill")
                            .font(.largeTitle)
                            .foregroundColor(.cyan)

                        if useCelsius {
                            Text("14°C")
                                .font(.system(size: 64))
                                .foregroundColor(.white)
                            Text("Light Rain • H: 16°  L: 11°")
                                .font(.subheadline)
                                .foregroundColor(.gray)
                        } else {
                            Text("57°F")
                                .font(.system(size: 64))
                                .foregroundColor(.white)
                            Text("Light Rain • H: 61°  L: 52°")
                                .font(.subheadline)
                                .foregroundColor(.gray)
                        }

                        Text("Tokyo, Japan")
                            .font(.title3)
                            .foregroundColor(.white)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(24)
                    .background(Color.indigo)
                    .cornerRadius(20)
                } else if city == "Reykjavik" {
                    VStack(spacing: 8) {
                        Image(systemName: "snowflake")
                            .font(.largeTitle)
                            .foregroundColor(.cyan)

                        if useCelsius {
                            Text("-2°C")
                                .font(.system(size: 64))
                                .foregroundColor(.white)
                            Text("Snow Showers • H: 0°  L: -5°")
                                .font(.subheadline)
                                .foregroundColor(.gray)
                        } else {
                            Text("28°F")
                                .font(.system(size: 64))
                                .foregroundColor(.white)
                            Text("Snow Showers • H: 32°  L: 23°")
                                .font(.subheadline)
                                .foregroundColor(.gray)
                        }

                        Text("Reykjavik, Iceland")
                            .font(.title3)
                            .foregroundColor(.white)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(24)
                    .background(Color.indigo)
                    .cornerRadius(20)
                } else {
                    VStack(spacing: 8) {
                        Image(systemName: "sun.max.fill")
                            .font(.largeTitle)
                            .foregroundColor(.yellow)

                        if useCelsius {
                            Text("18°C")
                                .font(.system(size: 64))
                                .foregroundColor(.white)
                            Text("Mostly Clear • H: 20°  L: 12°")
                                .font(.subheadline)
                                .foregroundColor(.gray)
                        } else {
                            Text("64°F")
                                .font(.system(size: 64))
                                .foregroundColor(.white)
                            Text("Mostly Clear • H: 68°  L: 54°")
                                .font(.subheadline)
                                .foregroundColor(.gray)
                        }

                        Text("San Francisco, CA")
                            .font(.title3)
                            .foregroundColor(.white)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(24)
                    .background(Color.indigo)
                    .cornerRadius(20)
                }

                VStack(spacing: 12) {
                    HStack {
                        Text("Hourly")
                            .font(.headline)
                            .foregroundColor(.white)
                        Spacer()
                        Text("Today")
                            .font(.caption)
                            .foregroundColor(.gray)
                    }

                    HStack(spacing: 16) {
                        VStack(spacing: 6) {
                            Text("Now")
                                .font(.caption)
                                .foregroundColor(.gray)
                            Image(systemName: "sun.max.fill")
                                .foregroundColor(.yellow)
                            if useCelsius {
                                Text("18°")
                                    .font(.subheadline)
                                    .foregroundColor(.white)
                            } else {
                                Text("64°")
                                    .font(.subheadline)
                                    .foregroundColor(.white)
                            }
                        }

                        Spacer()

                        VStack(spacing: 6) {
                            Text("2 PM")
                                .font(.caption)
                                .foregroundColor(.gray)
                            Image(systemName: "cloud.sun.fill")
                                .foregroundColor(.yellow)
                            if useCelsius {
                                Text("19°")
                                    .font(.subheadline)
                                    .foregroundColor(.white)
                            } else {
                                Text("66°")
                                    .font(.subheadline)
                                    .foregroundColor(.white)
                            }
                        }

                        Spacer()

                        VStack(spacing: 6) {
                            Text("5 PM")
                                .font(.caption)
                                .foregroundColor(.gray)
                            Image(systemName: "wind")
                                .foregroundColor(.cyan)
                            if useCelsius {
                                Text("16°")
                                    .font(.subheadline)
                                    .foregroundColor(.white)
                            } else {
                                Text("61°")
                                    .font(.subheadline)
                                    .foregroundColor(.white)
                            }
                        }

                        Spacer()

                        VStack(spacing: 6) {
                            Text("8 PM")
                                .font(.caption)
                                .foregroundColor(.gray)
                            Image(systemName: "moon.stars.fill")
                                .foregroundColor(.cyan)
                            if useCelsius {
                                Text("13°")
                                    .font(.subheadline)
                                    .foregroundColor(.white)
                            } else {
                                Text("55°")
                                    .font(.subheadline)
                                    .foregroundColor(.white)
                            }
                        }
                    }
                }
                .padding(16)
                .background(Color.blue)
                .cornerRadius(16)

                VStack(spacing: 12) {
                    HStack {
                        Text("5-Day Forecast")
                            .font(.headline)
                            .foregroundColor(.white)
                        Spacer()
                    }

                    HStack {
                        Text("Mon")
                            .font(.body)
                            .foregroundColor(.white)
                        Spacer()
                        Image(systemName: "sun.max.fill")
                            .foregroundColor(.yellow)
                        Spacer()
                        if useCelsius {
                            Text("12° / 20°")
                                .font(.subheadline)
                                .foregroundColor(.white)
                        } else {
                            Text("54° / 68°")
                                .font(.subheadline)
                                .foregroundColor(.white)
                        }
                    }

                    Divider()

                    HStack {
                        Text("Tue")
                            .font(.body)
                            .foregroundColor(.white)
                        Spacer()
                        Image(systemName: "cloud.sun.fill")
                            .foregroundColor(.yellow)
                        Spacer()
                        if useCelsius {
                            Text("11° / 18°")
                                .font(.subheadline)
                                .foregroundColor(.white)
                        } else {
                            Text("52° / 65°")
                                .font(.subheadline)
                                .foregroundColor(.white)
                        }
                    }

                    Divider()

                    HStack {
                        Text("Wed")
                            .font(.body)
                            .foregroundColor(.white)
                        Spacer()
                        Image(systemName: "cloud.rain.fill")
                            .foregroundColor(.cyan)
                        Spacer()
                        if useCelsius {
                            Text("10° / 15°")
                                .font(.subheadline)
                                .foregroundColor(.white)
                        } else {
                            Text("50° / 59°")
                                .font(.subheadline)
                                .foregroundColor(.white)
                        }
                    }

                    Divider()

                    HStack {
                        Text("Thu")
                            .font(.body)
                            .foregroundColor(.white)
                        Spacer()
                        Image(systemName: "cloud.fill")
                            .foregroundColor(.gray)
                        Spacer()
                        if useCelsius {
                            Text("11° / 17°")
                                .font(.subheadline)
                                .foregroundColor(.white)
                        } else {
                            Text("52° / 62°")
                                .font(.subheadline)
                                .foregroundColor(.white)
                        }
                    }

                    Divider()

                    HStack {
                        Text("Fri")
                            .font(.body)
                            .foregroundColor(.white)
                        Spacer()
                        Image(systemName: "sun.max.fill")
                            .foregroundColor(.yellow)
                        Spacer()
                        if useCelsius {
                            Text("13° / 21°")
                                .font(.subheadline)
                                .foregroundColor(.white)
                        } else {
                            Text("55° / 70°")
                                .font(.subheadline)
                                .foregroundColor(.white)
                        }
                    }
                }
                .padding(16)
                .background(Color.blue)
                .cornerRadius(16)
            }
            .padding(16)
        }
    }
}
